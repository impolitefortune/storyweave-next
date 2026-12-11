import { z } from 'zod';
import type { PromptBlock } from '../llm/messages.js';
import type { ActionIntent } from '../rules/actionArbiter.js';
import type { StateChangeProposal } from '../rules/conflictArbiter.js';
import { buildRuleStatusSnapshot, type RuleTurnEvaluation } from '../rules/ruleEvaluator.js';
import {
  RuleStateScalarSchema,
  type EngineMode,
  type RulePack,
  type RuleStateScalar,
  type UiTemplate,
} from '../types/index.js';

/** 状态快照内置元数据保留键 */
export const STATUS_SNAPSHOT_META_KEY = '__sw';

export interface StatusSnapshotMeta {
  readonly version: 1;
  readonly mode: EngineMode;
  readonly source: 'rule_engine' | 'quick_extract' | 'initial';
  readonly turn: number;
  readonly baseValues?: Record<string, number>;
  readonly cycles?: ReadonlyArray<{
    readonly cycleId: string;
    readonly name: string;
    readonly phaseName: string;
    readonly remainingInPhase: number;
  }>;
  readonly attributeDefs?: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly min: number;
    readonly max: number;
    readonly unit: string;
  }>;
  readonly blockedReason?: string;
  readonly updatedAt: number;
}

export interface SandboxStatusPayload {
  readonly mode: EngineMode;
  readonly source: 'rule_engine' | 'quick_extract' | 'initial';
  readonly turn: number;
  readonly values: Record<string, unknown>;
  readonly meta: {
    readonly cycles: StatusSnapshotMeta['cycles'];
    readonly attributeDefs: StatusSnapshotMeta['attributeDefs'];
    readonly blockedReason?: string;
    readonly updatedAt: number;
  };
}

export interface QuickStatusExtractionResult {
  readonly cleanText: string;
  readonly extracted: Record<string, unknown> | null;
  readonly mergedSnapshot: Record<string, unknown> | null;
  readonly valid: boolean;
}

const SW_STATUS_BLOCK_RE = /```sw-status\s*([\s\S]*?)```/gi;
const GENERIC_JSON_FENCE_RE = /```(?:json)?\s*([\s\S]*?)```/i;

/** 轻聊模式：基于 UI 模板的 variableSchema 生成状态变量输出指令块 */
export function buildQuickStatusPromptBlock(template: UiTemplate): PromptBlock | null {
  if (!template.enabled) return null;
  const schemaEntries = Object.entries(template.variableSchema);
  if (schemaEntries.length === 0) return null;

  const schemaDesc = schemaEntries
    .map(([key, desc]) => `- "${key}": ${typeof desc === 'string' ? desc : JSON.stringify(desc)}`)
    .join('\n');

  return {
    id: `quick_status_extract_${template.id}`,
    role: 'system',
    content: [
      '【动态状态栏数据同步协议】',
      '请先正常完成角色剧情回复，然后在整段回复的最末尾附带一个 ```sw-status JSON 代码块，仅更新本回合对应的状态字段：',
      schemaDesc,
      '要求：必须为合法 JSON 对象，字段名严格一致，勿在代码块内添加注释。',
    ].join('\n'),
    priority: 960,
    pinned: true,
  };
}

/** 轻量清理 JSON 文本（移除对象/数组末尾悬空逗号） */
function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const sanitized = trimmed.replace(/,\s*([}\]])/g, '$1');
  try {
    const parsed: unknown = JSON.parse(sanitized);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/** 从轻聊回复中提取并剥离 ```sw-status ... ``` 代码块，保留干净的剧情正文 */
export function extractQuickStatusFromText(
  rawText: string,
  previousSnapshot?: Record<string, unknown> | null,
  turn = 1,
  now = Date.now(),
): QuickStatusExtractionResult {
  const matches = [...rawText.matchAll(SW_STATUS_BLOCK_RE)];
  if (matches.length === 0) {
    return {
      cleanText: rawText,
      extracted: null,
      mergedSnapshot: previousSnapshot ?? null,
      valid: false,
    };
  }

  const lastMatch = matches[matches.length - 1];
  const jsonBody = lastMatch?.[1] ?? '';
  const parsed = tryParseJsonObject(jsonBody);
  const cleanText = rawText.replace(SW_STATUS_BLOCK_RE, '').trim();

  if (!parsed) {
    return {
      cleanText,
      extracted: null,
      mergedSnapshot: previousSnapshot ?? null,
      valid: false,
    };
  }

  // 剥离任何可能伪造的 __sw 元数据键，防止污染内核状态
  const safeExtracted: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (k === STATUS_SNAPSHOT_META_KEY || k === '__proto__' || k === 'constructor') continue;
    safeExtracted[k] = v;
  }

  const prevClean = extractPlainValuesFromSnapshot(previousSnapshot);
  const meta: StatusSnapshotMeta = {
    version: 1,
    mode: 'quick',
    source: 'quick_extract',
    turn,
    updatedAt: now,
  };

  return {
    cleanText,
    extracted: safeExtracted,
    mergedSnapshot: {
      ...prevClean,
      ...safeExtracted,
      [STATUS_SNAPSHOT_META_KEY]: meta,
    },
    valid: true,
  };
}

/** 规则 Agent 结构化输出协议（强制优先走 ActionIntent，严禁 AI 伪造来源优先级） */
const StructuredActionIntentSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('move'),
    targetLocationId: z.string().trim().min(1),
    actorId: z.string().trim().min(1).optional(),
  }),
  z.object({
    type: z.literal('act'),
    actionTags: z.array(z.string().trim().min(1)).default([]),
    text: z.string().optional(),
    actorId: z.string().trim().min(1).optional(),
  }),
]);

const RawAiProposalSchema = z.object({
  targetKey: z.string().trim().min(1),
  value: RuleStateScalarSchema,
  reason: z.string().trim().default('AI 叙事提案'),
  aiConfidence: z.number().min(0).max(1).optional(),
});

export const RuleAgentStructuredOutputSchema = z.object({
  actionIntent: StructuredActionIntentSchema.optional(),
  proposals: z.array(RawAiProposalSchema).default([]),
  summary: z.string().optional(),
});

export interface ParsedRuleAgentOutput {
  readonly actionIntent?: ActionIntent;
  readonly proposals: StateChangeProposal[];
  readonly summary?: string;
  readonly valid: boolean;
}

/** 生成规则 Agent 提示词：引导输出严格结构化 ActionIntent 与 AI 数值提案 */
export function buildRuleAgentMessages(input: {
  readonly rulePack: RulePack;
  readonly currentValues: Readonly<Record<string, number>>;
  readonly userInput: string;
  readonly recentSummary?: string;
  readonly locationIds?: readonly string[];
}): Array<{ readonly role: 'system' | 'user'; readonly content: string }> {
  const attrList = input.rulePack.attributes
    .map(
      (a) =>
        `- ${a.key} (${a.label}): 当前=${input.currentValues[a.key] ?? a.initial}, 区间=[${a.min}, ${a.max}]${a.decayPerTurn !== 0 ? ' [由代码自动衰减，AI提案会被忽略]' : ''}`,
    )
    .join('\n');

  const locHint =
    input.locationIds && input.locationIds.length > 0
      ? `可用地点 ID：${input.locationIds.join(', ')}`
      : '若为移动行动可给出 targetLocationId，否则输出 type="act" 及语义 actionTags。';

  return [
    {
      role: 'system',
      content: [
        '你是确定性跑团规则的意图提取器，仅负责将玩家行动结构化，最终数值由代码层规则引擎裁决。',
        '严格只输出一个合法 JSON 对象，不要输出任何额外解释文本：',
        '{',
        '  "actionIntent": { "type": "act", "actionTags": ["explore"] } 或 { "type": "move", "targetLocationId": "loc_id" },',
        '  "proposals": [{ "targetKey": "hp", "value": 90, "reason": "简短原因", "aiConfidence": 0.8 }],',
        '  "summary": "一句话意图概述"',
        '}',
        `【当前属性 Schema】\n${attrList || '（无数值属性）'}`,
        locHint,
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        input.recentSummary ? `【近期上下文】\n${input.recentSummary}` : '',
        `【玩家本回合输入】\n${input.userInput}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

/** 容错解析规则 Agent 返回的结构化 JSON，所有提案强制锁定为 `source: 'ai_proposal'` */
export function parseRuleAgentOutput(rawText: string, now = Date.now()): ParsedRuleAgentOutput {
  const fenced = rawText.match(GENERIC_JSON_FENCE_RE);
  const candidate = fenced?.[1] ?? rawText;
  const startIdx = candidate.indexOf('{');
  const endIdx = candidate.lastIndexOf('}');
  const sliced = startIdx >= 0 && endIdx > startIdx ? candidate.slice(startIdx, endIdx + 1) : '';
  const obj = tryParseJsonObject(sliced);

  if (!obj) {
    return { proposals: [], valid: false };
  }

  const parsed = RuleAgentStructuredOutputSchema.safeParse(obj);
  if (!parsed.success) {
    return { proposals: [], valid: false };
  }

  const proposals: StateChangeProposal[] = parsed.data.proposals.map((p, idx) => ({
    id: `ai_prop_${now}_${idx}`,
    targetKey: p.targetKey,
    value: p.value,
    // 铁律：AI 生成的提案永远只能是 ai_proposal，绝不允许越权伪造 manual / hard_rule
    source: 'ai_proposal',
    reason: p.reason,
    ...(p.aiConfidence !== undefined ? { aiConfidence: p.aiConfidence } : {}),
    timestamp: now,
  }));

  return {
    ...(parsed.data.actionIntent ? { actionIntent: parsed.data.actionIntent } : {}),
    proposals,
    ...(parsed.data.summary ? { summary: parsed.data.summary } : {}),
    valid: true,
  };
}

/** 将确定性规则引擎结算结果序列化为落库用 `statusSnapshot`（兼顾基础真源恢复与沙箱渲染） */
export function buildRuleMessageSnapshot(
  evaluation: RuleTurnEvaluation,
  options?: { readonly blockedReason?: string; readonly now?: number },
): Record<string, unknown> {
  const scalarMap: Record<string, RuleStateScalar> = buildRuleStatusSnapshot(evaluation);
  const meta: StatusSnapshotMeta = {
    version: 1,
    mode: 'narrative',
    source: 'rule_engine',
    turn: evaluation.turn,
    baseValues: { ...evaluation.baseValues },
    cycles: evaluation.cycles.map((c) => ({
      cycleId: c.cycleId,
      name: c.cycleName,
      phaseName: c.phaseName,
      remainingInPhase: c.remainingInPhase,
    })),
    attributeDefs: evaluation.resolvedAttributes.map((a) => ({
      key: a.key,
      label: a.label,
      min: a.min,
      max: a.max,
      unit: a.unit,
    })),
    ...(options?.blockedReason ? { blockedReason: options.blockedReason } : {}),
    updatedAt: options?.now ?? Date.now(),
  };

  return {
    ...scalarMap,
    [STATUS_SNAPSHOT_META_KEY]: meta,
  };
}

/** 读取快照内的内核元数据 */
export function readSnapshotMeta(
  snapshot: Record<string, unknown> | null | undefined,
): StatusSnapshotMeta | null {
  if (!snapshot) return null;
  const raw = snapshot[STATUS_SNAPSHOT_META_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (rec['version'] !== 1) return null;
  return raw as StatusSnapshotMeta;
}

/** 提取剔除了内部 `__sw` 元数据的纯展示键值对 */
export function extractPlainValuesFromSnapshot(
  snapshot: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!snapshot) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(snapshot)) {
    if (k === STATUS_SNAPSHOT_META_KEY) continue;
    out[k] = v;
  }
  return out;
}

/** 将任意消息状态快照转换为前端沙箱 iframe 所需的标准化只读数据结构 */
export function toSandboxStatusPayload(
  snapshot: Record<string, unknown> | null | undefined,
  fallbackMode: EngineMode = 'quick',
): SandboxStatusPayload {
  const meta = readSnapshotMeta(snapshot);
  return {
    mode: meta?.mode ?? fallbackMode,
    source: meta?.source ?? (fallbackMode === 'narrative' ? 'rule_engine' : 'quick_extract'),
    turn: meta?.turn ?? 0,
    values: extractPlainValuesFromSnapshot(snapshot),
    meta: {
      cycles: meta?.cycles ?? [],
      attributeDefs: meta?.attributeDefs ?? [],
      ...(meta?.blockedReason ? { blockedReason: meta.blockedReason } : {}),
      updatedAt: meta?.updatedAt ?? Date.now(),
    },
  };
}
