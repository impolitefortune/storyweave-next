import {
  filterMemoriesForCharacter,
  getMessageActiveContent,
} from '../engine/visibilityProjection.js';
import type { PromptBlock } from '../llm/messages.js';
import type { Memory, Message, SessionMemoryConfig } from '../types/index.js';
import { DEFAULT_SESSION_MEMORY_CONFIG } from '../types/session.js';
import { buildMatchedExcerpt, extractSearchTerms, scoreTextMatch } from './memoryTokenizer.js';

export interface RetrievedMemoryHit {
  readonly memory: Memory;
  readonly score: number;
  readonly matchedTerms: string[];
  readonly excerpt: string;
}

export interface RetrieveMemoriesInput {
  readonly memories: readonly Memory[];
  readonly queryText: string;
  readonly topK: number;
  /** 观察者角色 ID；传 null 时仅允许检索公开记忆（ownerCharacterId === null） */
  readonly viewerCharacterId?: string | null;
  readonly enablePrivateMemory?: boolean;
  /** 已固定放入静态前缀区的记忆 ID，避免重复召回 */
  readonly excludeIds?: ReadonlySet<string>;
  readonly now?: number;
}

function filterVisibleMemories(
  memories: readonly Memory[],
  viewerCharacterId: string | null | undefined,
  enablePrivateMemory: boolean,
): Memory[] {
  if (!viewerCharacterId) {
    return memories.filter((m) => m.ownerCharacterId === null);
  }
  return filterMemoriesForCharacter(memories, viewerCharacterId, enablePrivateMemory);
}

/**
 * 相关性记忆检索（彻底修复旧版「零命中仍填满 topK」缺陷）：
 * 1. 先执行物理级私有记忆隔离；
 * 2. 若查询无有效检索词，或候选记忆词面重合分 lexicalScore === 0，严格剔除，绝不按重要度/时间凑数；
 * 3. 仅对真实命中的记忆叠加重要度与新鲜度微调排序。
 */
export function retrieveRelevantMemories(input: RetrieveMemoriesInput): RetrievedMemoryHit[] {
  const limit = Math.max(0, Math.floor(input.topK));
  if (limit === 0) return [];

  const queryTerms = extractSearchTerms(input.queryText);
  if (queryTerms.length === 0) return [];

  const now = input.now ?? Date.now();
  const visible = filterVisibleMemories(
    input.memories,
    input.viewerCharacterId,
    input.enablePrivateMemory ?? true,
  );

  const scored: RetrievedMemoryHit[] = [];
  for (const memory of visible) {
    if (input.excludeIds?.has(memory.id)) continue;

    const match = scoreTextMatch(queryTerms, memory.content, memory.keywords);
    // 关键红线：零真实词命中严禁入围，杜绝旧版填满 topK 污染上下文
    if (match.lexicalScore <= 0 || match.matchedTerms.length === 0) {
      continue;
    }

    const importanceBoost = (memory.importance ?? 5) * 0.12;
    const ageHours = Math.max(0, (now - memory.updatedAt) / 3_600_000);
    const recencyBoost = 0.25 / (1 + ageHours / 24);
    const totalScore =
      Math.round((match.lexicalScore + importanceBoost + recencyBoost) * 1000) / 1000;

    scored.push({
      memory,
      score: totalScore,
      matchedTerms: match.matchedTerms,
      excerpt: buildMatchedExcerpt(memory.content, match.matchedTerms, 120),
    });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.memory.importance - a.memory.importance ||
      b.memory.updatedAt - a.memory.updatedAt,
  );

  return scored.slice(0, limit);
}

export interface LayeredMemoryContextInput {
  readonly historyMessages: readonly Message[];
  readonly allMemories: readonly Memory[];
  readonly userInput?: string;
  readonly config?: Partial<SessionMemoryConfig>;
  readonly viewerCharacterId?: string | null;
  readonly enablePrivateMemory?: boolean;
  readonly now?: number;
}

export interface LayeredMemoryContextResult {
  /** 经最近 N 楼滑动窗口裁剪后的历史消息（传给 Prompt 构建，不影响规则状态恢复） */
  readonly windowedMessages: Message[];
  /** 因超出滑动窗口而被移出近期原文窗口的旧对话条数 */
  readonly droppedOldMessageCount: number;
  /** 放入静态前缀区（placeholder_memory）的稳定记忆文本（钉住 + 最近阶段摘要），保护 Prompt Cache */
  readonly staticMemoryLines: string[];
  /** 静态前缀区已使用的记忆 ID 列表 */
  readonly staticMemoryIds: string[];
  /** 本回合按相关性动态召回的记忆命中详情（零命中为空数组） */
  readonly retrievedHits: RetrievedMemoryHit[];
  /** 动态记忆注入块（放历史之后，不击穿静态前缀 Cache；零命中为 null） */
  readonly dynamicMemoryBlock: PromptBlock | null;
}

function formatMemoryLine(memory: Memory): string {
  const scopePrefix = memory.ownerCharacterId ? '[私有记忆]' : '';
  const kindTag = memory.kind === 'summary' ? '[阶段摘要]' : '[长期事实]';
  const floorTag = memory.turnRange
    ? `(第${memory.turnRange.startFloor}-${memory.turnRange.endFloor}楼)`
    : '';
  return `${scopePrefix}${kindTag}${floorTag} ${memory.content}`.trim();
}

/** 规范化补全会话记忆配置（兼容旧库未含 memoryConfig 的会话） */
export function resolveMemoryConfig(config?: Partial<SessionMemoryConfig>): SessionMemoryConfig {
  return {
    enabled: config?.enabled ?? DEFAULT_SESSION_MEMORY_CONFIG.enabled,
    recentWindowSize: config?.recentWindowSize ?? DEFAULT_SESSION_MEMORY_CONFIG.recentWindowSize,
    summaryBatchSize: config?.summaryBatchSize ?? DEFAULT_SESSION_MEMORY_CONFIG.summaryBatchSize,
    retrievalTopK: config?.retrievalTopK ?? DEFAULT_SESSION_MEMORY_CONFIG.retrievalTopK,
    staticSummaryCount:
      config?.staticSummaryCount ?? DEFAULT_SESSION_MEMORY_CONFIG.staticSummaryCount,
    autoSummarize: config?.autoSummarize ?? DEFAULT_SESSION_MEMORY_CONFIG.autoSummarize,
  };
}

/**
 * 统一构造单回合分层记忆上下文：
 * - 关闭分层记忆时：完整保留全部历史 + 沿用旧行为注入可见记忆；
 * - 开启分层记忆时：
 *   1. 保留最近 `recentWindowSize` 条主干对话消息；
 *   2. 静态区稳定注入「钉住记忆 + 最近 `staticSummaryCount` 条阶段摘要」以命中 Prompt Cache；
 *   3. 动态区按当前用户输入与最近 1 条上下文关键词做严格相关性召回（零命中不注入）。
 */
export function prepareLayeredMemoryContext(
  input: LayeredMemoryContextInput,
): LayeredMemoryContextResult {
  const cfg = resolveMemoryConfig(input.config);
  const enablePrivate = input.enablePrivateMemory ?? true;
  const visibleMemories = filterVisibleMemories(
    input.allMemories,
    input.viewerCharacterId,
    enablePrivate,
  );

  if (!cfg.enabled) {
    return {
      windowedMessages: [...input.historyMessages],
      droppedOldMessageCount: 0,
      staticMemoryLines: visibleMemories.map(formatMemoryLine),
      staticMemoryIds: visibleMemories.map((m) => m.id),
      retrievedHits: [],
      dynamicMemoryBlock: null,
    };
  }

  // 1. 最近 N 楼滑动窗口裁剪（仅按对话消息计数，保留末尾 recentWindowSize 条）
  const dialogueMessages = input.historyMessages.filter(
    (m) => m.role === 'user' || m.role === 'assistant',
  );
  const keepCount = Math.max(1, cfg.recentWindowSize);
  const droppedOldMessageCount = Math.max(0, dialogueMessages.length - keepCount);
  const windowedMessages =
    droppedOldMessageCount > 0 ? dialogueMessages.slice(-keepCount) : [...dialogueMessages];

  // 2. 静态前缀记忆：钉住记忆 + 最近 N 条阶段摘要（按创建时间升序稳定排列以保护 Prompt Cache）
  const pinnedMemories = visibleMemories
    .filter((m) => m.pinned)
    .sort((a, b) => a.createdAt - b.createdAt);
  const pinnedIds = new Set(pinnedMemories.map((m) => m.id));

  const recentSummaries =
    cfg.staticSummaryCount > 0
      ? visibleMemories
          .filter((m) => m.kind === 'summary' && !pinnedIds.has(m.id))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, cfg.staticSummaryCount)
          .sort((a, b) => a.createdAt - b.createdAt)
      : [];

  const staticMemories = [...pinnedMemories, ...recentSummaries];
  const staticIdSet = new Set(staticMemories.map((m) => m.id));

  // 3. 动态相关性检索：仅从当前用户输入（若重生成无输入则取最近一条用户消息）+ 最近一条助手机要构建查询
  const lastUserMsg = [...windowedMessages].reverse().find((m) => m.role === 'user');
  const lastAssistantMsg = [...windowedMessages].reverse().find((m) => m.role === 'assistant');
  const queryParts = [
    input.userInput?.trim() || (lastUserMsg ? getMessageActiveContent(lastUserMsg).trim() : ''),
    lastAssistantMsg ? getMessageActiveContent(lastAssistantMsg).trim().slice(0, 160) : '',
  ].filter(Boolean);

  const retrievedHits = retrieveRelevantMemories({
    memories: visibleMemories,
    queryText: queryParts.join('\n'),
    topK: cfg.retrievalTopK,
    viewerCharacterId: input.viewerCharacterId,
    enablePrivateMemory: enablePrivate,
    excludeIds: staticIdSet,
    ...(input.now !== undefined ? { now: input.now } : {}),
  });

  const dynamicMemoryBlock: PromptBlock | null =
    retrievedHits.length > 0
      ? {
          id: 'retrieved_relevant_memories',
          role: 'system',
          content: [
            '【本回合相关性召回记忆】',
            ...retrievedHits.map(
              (h) =>
                `- ${formatMemoryLine(h.memory)}（命中词：${h.matchedTerms.slice(0, 5).join('、')}）`,
            ),
          ].join('\n'),
          priority: 560,
        }
      : null;

  return {
    windowedMessages,
    droppedOldMessageCount,
    staticMemoryLines: staticMemories.map(formatMemoryLine),
    staticMemoryIds: staticMemories.map((m) => m.id),
    retrievedHits,
    dynamicMemoryBlock,
  };
}
