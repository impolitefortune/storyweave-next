import { resolveStageCallTarget } from '../engine/narrativeStages.js';
import { getMessageActiveContent } from '../engine/visibilityProjection.js';
import type { LlmGateway } from '../llm/gateway.js';
import { LlmAbortedError, type LlmMessage } from '../llm/types.js';
import type {
  AbortSignalLike,
  Character,
  Memory,
  Message,
  ModelRoute,
  Provider,
  Session,
  SessionMemoryConfig,
} from '../types/index.js';
import { resolveMemoryConfig } from './memoryRetriever.js';
import { extractSearchTerms } from './memoryTokenizer.js';

export interface IndexedDialogueMessage {
  readonly floor: number;
  readonly message: Message;
}

export interface MemorySummaryBatch {
  /** null 表示公开剧情摘要；非空表示仅归属该角色的私有剧情摘要（绝不向他者泄露） */
  readonly ownerCharacterId: string | null;
  readonly items: IndexedDialogueMessage[];
  readonly startFloor: number;
  readonly endFloor: number;
}

export interface IncrementalSummaryPlan {
  readonly totalDialogueCount: number;
  readonly windowMessageCount: number;
  readonly outOfWindowCount: number;
  readonly coveredMessageCount: number;
  readonly pendingMessageCount: number;
  readonly batches: MemorySummaryBatch[];
}

export interface PlanSummaryInput {
  readonly historyMessages: readonly Message[];
  readonly existingMemories: readonly Memory[];
  readonly config?: Partial<SessionMemoryConfig>;
  readonly enablePrivateMemory?: boolean;
  /** 为 true 时允许将不足一个 batchSize 的剩余旧楼层也纳入补录（手动一键补录模式） */
  readonly forceFlushPartial?: boolean;
  /** 单词调度最多生成的批次数，避免超长会话单次并发过载 */
  readonly maxBatches?: number;
}

/**
 * 规划当前会话需要增量补录的记忆摘要批次：
 * - 仅针对已滑出「最近 N 楼滑动窗口」且尚未被现有 summary 覆盖的历史对话消息；
 * - 严格按可见性分桶：公开消息归入公开摘要桶，私有消息归入对应角色私有摘要桶，杜绝借摘要泄露私有记忆。
 */
export function planIncrementalSummaryBatches(input: PlanSummaryInput): IncrementalSummaryPlan {
  const cfg = resolveMemoryConfig(input.config);
  const dialogue: IndexedDialogueMessage[] = [];
  let floor = 0;
  for (const msg of input.historyMessages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    floor += 1;
    dialogue.push({ floor, message: msg });
  }

  const totalDialogueCount = dialogue.length;
  const keepCount = Math.max(1, cfg.recentWindowSize);
  const outOfWindowEnd = Math.max(0, totalDialogueCount - keepCount);
  const outOfWindow = dialogue.slice(0, outOfWindowEnd);

  // 按 owner 维度记录已被 summary 覆盖的消息 ID（同一私有消息对多个角色可见时各自独立记录）
  const coveredByOwner = new Map<string, Set<string>>();
  const markCovered = (ownerKey: string, msgId: string): void => {
    const set = coveredByOwner.get(ownerKey) ?? new Set<string>();
    set.add(msgId);
    coveredByOwner.set(ownerKey, set);
  };
  for (const mem of input.existingMemories) {
    if (mem.kind !== 'summary') continue;
    const ownerKey = mem.ownerCharacterId ?? '__public__';
    for (const id of mem.sourceMessageIds) {
      markCovered(ownerKey, id);
    }
  }

  const buckets = new Map<
    string,
    { ownerCharacterId: string | null; items: IndexedDialogueMessage[] }
  >();
  const pushBucket = (ownerCharacterId: string | null, item: IndexedDialogueMessage): void => {
    const key = ownerCharacterId ?? '__public__';
    if (coveredByOwner.get(key)?.has(item.message.id)) return;
    const bucket = buckets.get(key) ?? { ownerCharacterId, items: [] };
    bucket.items.push(item);
    buckets.set(key, bucket);
  };

  let coveredMessageCount = 0;
  for (const item of outOfWindow) {
    const vis = item.message.visibility;
    if (!input.enablePrivateMemory || vis.mode === 'public') {
      if (coveredByOwner.get('__public__')?.has(item.message.id)) {
        coveredMessageCount += 1;
      } else {
        pushBucket(null, item);
      }
      continue;
    }

    let allOwnersCovered = true;
    for (const charId of vis.visibleToCharacterIds) {
      if (!coveredByOwner.get(charId)?.has(item.message.id)) {
        allOwnersCovered = false;
        pushBucket(charId, item);
      }
    }
    if (allOwnersCovered) {
      coveredMessageCount += 1;
    }
  }

  const batchSize = Math.max(2, cfg.summaryBatchSize);
  const maxBatches = Math.max(1, input.maxBatches ?? 3);
  const batches: MemorySummaryBatch[] = [];
  let pendingMessageCount = 0;

  for (const bucket of buckets.values()) {
    pendingMessageCount += bucket.items.length;
    let offset = 0;
    while (offset < bucket.items.length && batches.length < maxBatches) {
      const remaining = bucket.items.length - offset;
      if (remaining < batchSize && !input.forceFlushPartial) break;
      const slice = bucket.items.slice(offset, offset + batchSize);
      if (slice.length === 0) break;
      batches.push({
        ownerCharacterId: bucket.ownerCharacterId,
        items: slice,
        startFloor: slice[0]!.floor,
        endFloor: slice[slice.length - 1]!.floor,
      });
      offset += slice.length;
    }
  }

  return {
    totalDialogueCount,
    windowMessageCount: Math.min(totalDialogueCount, keepCount),
    outOfWindowCount: outOfWindow.length,
    coveredMessageCount,
    pendingMessageCount,
    batches,
  };
}

export interface ParsedSummaryPayload {
  readonly summary: string;
  readonly keywords: string[];
  readonly facts: ReadonlyArray<{
    readonly content: string;
    readonly keywords: string[];
    readonly importance: number;
  }>;
}

/** 构造专用总结模型（memory_summary）的增量摘要提示词 */
export function buildSummaryPromptMessages(input: {
  readonly batch: MemorySummaryBatch;
  readonly charactersById: ReadonlyMap<string, Character>;
  readonly userName?: string;
  readonly previousSummary?: string;
}): LlmMessage[] {
  const userLabel = input.userName?.trim() || '玩家';
  const ownerName = input.batch.ownerCharacterId
    ? (input.charactersById.get(input.batch.ownerCharacterId)?.name ?? input.batch.ownerCharacterId)
    : null;

  const transcript = input.batch.items
    .map(({ floor, message }) => {
      const speaker =
        message.role === 'user'
          ? userLabel
          : message.speakerCharacterId
            ? (input.charactersById.get(message.speakerCharacterId)?.name ?? '角色')
            : '旁白';
      const content = getMessageActiveContent(message).trim();
      return `[第${floor}楼 · ${speaker}] ${content}`;
    })
    .join('\n\n');

  const scopeNotice = ownerName
    ? `本次为角色「${ownerName}」的专属私有记忆片段总结，只归纳该角色亲历的信息。`
    : '本次为公开剧情阶段总结，仅提炼客观发生的剧情进展、人物关系变化、关键约定、物品与伏笔。';

  return [
    {
      role: 'system',
      content: [
        '你是叙事记忆整理专家。请把提供的历史对话压缩为简洁、忠实原文的阶段摘要与高价值长期事实。',
        scopeNotice,
        '要求：严禁编造未发生的事实；摘要控制在 120~260 字；最多提取 3 条高价值长期事实（如约定、秘密、关键物品、重要关系变动）。',
        '严格仅输出合法 JSON：',
        '{"summary":"阶段剧情摘要","keywords":["关键词1","关键词2"],"facts":[{"content":"长期事实","keywords":["关键词"],"importance":8}]}',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        input.previousSummary ? `【前情摘要参考】\n${input.previousSummary}` : '',
        `【待总结对话（第 ${input.batch.startFloor} 至 ${input.batch.endFloor} 楼）】\n${transcript}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

function normalizeKeywords(raw: unknown, fallbackText: string): string[] {
  const fromRaw = Array.isArray(raw)
    ? raw
        .filter((x): x is string => typeof x === 'string')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s.length <= 40)
    : [];
  const deduped = [...new Set(fromRaw)].slice(0, 12);
  if (deduped.length > 0) return deduped;
  return extractSearchTerms(fallbackText).slice(0, 8);
}

/** 容错解析总结模型 JSON 输出，若模型未严格返回 JSON 则平滑降级为纯文本摘要 */
export function parseSummaryLlmOutput(rawText: string): ParsedSummaryPayload {
  const trimmed = rawText.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
      const summary = typeof parsed['summary'] === 'string' ? parsed['summary'].trim() : '';
      if (summary) {
        const keywords = normalizeKeywords(parsed['keywords'], summary);
        const rawFacts = Array.isArray(parsed['facts']) ? parsed['facts'] : [];
        const facts = rawFacts
          .map((item) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
            const rec = item as Record<string, unknown>;
            const content = typeof rec['content'] === 'string' ? rec['content'].trim() : '';
            if (!content) return null;
            const rawImp = typeof rec['importance'] === 'number' ? rec['importance'] : 7;
            const importance = Math.max(0, Math.min(10, Math.round(rawImp)));
            return {
              content,
              keywords: normalizeKeywords(rec['keywords'], content),
              importance,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
          .slice(0, 4);
        return { summary, keywords, facts };
      }
    } catch {
      // 降级到纯文本解析
    }
  }

  const fallbackSummary = trimmed.replace(/^```[\w-]*\s*|\s*```$/g, '').trim();
  return {
    summary: fallbackSummary || '（本阶段对话已归档）',
    keywords: extractSearchTerms(fallbackSummary).slice(0, 8),
    facts: [],
  };
}

export interface ExecuteSummaryBatchInput {
  readonly gateway: LlmGateway;
  readonly session: Session;
  readonly batch: MemorySummaryBatch;
  readonly characters: readonly Character[];
  readonly userName?: string;
  readonly previousSummary?: string;
  readonly providers: readonly Provider[];
  readonly modelRoutes: readonly ModelRoute[];
  readonly signal: AbortSignalLike;
  readonly createId: () => string;
  readonly now?: () => number;
}

export interface ExecuteSummaryBatchResult {
  readonly memoriesToInsert: Memory[];
  readonly usageEntry: {
    readonly providerId: string;
    readonly modelId: string;
    readonly category: 'memory';
    readonly inputTokens: number;
    readonly cachedTokens: number;
    readonly outputTokens: number;
    readonly latencyMs: number;
  };
}

/** 调用专用摘要模型槽位（memory_summary，未配时回退会话主槽位）生成一轮增量记忆 */
export async function executeMemorySummaryBatch(
  input: ExecuteSummaryBatchInput,
): Promise<ExecuteSummaryBatchResult> {
  if (input.signal.aborted) throw new LlmAbortedError();

  const charactersById = new Map(input.characters.map((c) => [c.id, c]));
  const promptMessages = buildSummaryPromptMessages({
    batch: input.batch,
    charactersById,
    ...(input.userName ? { userName: input.userName } : {}),
    ...(input.previousSummary ? { previousSummary: input.previousSummary } : {}),
  });

  const target = resolveStageCallTarget(
    'memory_summary',
    input.session.activeRouteSlot,
    input.modelRoutes,
    input.providers,
    false,
  );

  const llmRes = await input.gateway.complete({
    ...(target.kind === 'slot'
      ? { slot: target.slot }
      : { provider: target.provider, modelId: target.modelId }),
    messages: promptMessages,
    responseFormat: { type: 'json_object' },
    signal: input.signal,
  });

  if (input.signal.aborted) throw new LlmAbortedError();

  const parsed = parseSummaryLlmOutput(llmRes.text);
  const ts = (input.now ?? Date.now)();
  const sourceMessageIds = input.batch.items.map((item) => item.message.id);
  const turnRange = {
    startFloor: input.batch.startFloor,
    endFloor: input.batch.endFloor,
  };

  const memoriesToInsert: Memory[] = [
    {
      id: input.createId(),
      sessionId: input.session.id,
      ownerCharacterId: input.batch.ownerCharacterId,
      kind: 'summary',
      content: parsed.summary,
      keywords: parsed.keywords,
      sourceMessageIds,
      importance: 7,
      pinned: false,
      turnRange,
      createdAt: ts,
      updatedAt: ts,
    },
    ...parsed.facts.map((fact, idx): Memory => ({
      id: input.createId(),
      sessionId: input.session.id,
      ownerCharacterId: input.batch.ownerCharacterId,
      kind: 'fact',
      content: fact.content,
      keywords: fact.keywords,
      sourceMessageIds,
      importance: fact.importance,
      pinned: false,
      turnRange,
      createdAt: ts + idx + 1,
      updatedAt: ts + idx + 1,
    })),
  ];

  return {
    memoriesToInsert,
    usageEntry: {
      providerId: llmRes.providerId,
      modelId: llmRes.modelId,
      category: 'memory',
      inputTokens: llmRes.usage.inputTokens,
      cachedTokens: llmRes.usage.cachedTokens,
      outputTokens: llmRes.usage.outputTokens,
      latencyMs: llmRes.latencyMs,
    },
  };
}
