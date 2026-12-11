import { z } from 'zod';
import { EngineModeSchema, EntityIdSchema, TimestampSchema } from './common.js';
import { ModelRouteSlotSchema } from './provider.js';

/** 属性自动衰减触发粒度 */
export const DecayGranularitySchema = z.enum(['per_turn', 'per_scene', 'per_world_time']);
export type DecayGranularity = z.infer<typeof DecayGranularitySchema>;

/** 确定性数值属性定义 */
export const StatusAttrDefSchema = z
  .object({
    key: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(120),
    min: z.number().finite(),
    max: z.number().finite(),
    initial: z.number().finite(),
    decayPerTurn: z.number().finite().default(0),
    decayGranularity: DecayGranularitySchema.default('per_turn'),
    thresholdValue: z.number().finite().optional(),
    thresholdLabel: z.string().trim().max(120).optional(),
    unit: z.string().max(32).default(''),
  })
  .refine((v) => v.min <= v.max, { message: '属性 min 不能大于 max' })
  .refine((v) => v.initial >= v.min && v.initial <= v.max, {
    message: '属性 initial 必须落在 [min, max] 区间内',
  });
export type StatusAttrDef = z.infer<typeof StatusAttrDefSchema>;

/** 种族对属性上下界与初值的覆写 */
export const RaceAttrOverrideSchema = z
  .object({
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    initial: z.number().finite().optional(),
  })
  .refine((v) => v.min === undefined || v.max === undefined || v.min <= v.max, {
    message: '种族覆写 min 不能大于 max',
  });
export type RaceAttrOverride = z.infer<typeof RaceAttrOverrideSchema>;

export const RaceOverrideSchema = z.object({
  raceId: EntityIdSchema,
  name: z.string().trim().min(1).max(120),
  attrOverrides: z.record(z.string(), RaceAttrOverrideSchema).default({}),
});
export type RaceOverride = z.infer<typeof RaceOverrideSchema>;

/** 公式求值定义 */
export const FormulaDefSchema = z.object({
  key: z.string().trim().min(1).max(80),
  expression: z.string().trim().min(1).max(500),
  targetKey: z.string().trim().min(1).max(80).optional(),
  description: z.string().default(''),
});
export type FormulaDef = z.infer<typeof FormulaDefSchema>;

/**
 * 周期阶段定义：
 * 强制 phases 与 durations 均非空且长度一致、每段持续正整数，从 Schema 层面根治旧版空 durations 死锁。
 */
export const CycleDefSchema = z
  .object({
    id: EntityIdSchema,
    name: z.string().trim().min(1).max(120),
    phases: z.array(z.string().trim().min(1)).min(1),
    durations: z.array(z.number().int().positive()).min(1),
    offset: z.number().int().default(0),
    unit: z.string().max(32).default('turn'),
  })
  .refine((v) => v.phases.length === v.durations.length, {
    message: '周期 phases 与 durations 数量必须一致',
  });
export type CycleDef = z.infer<typeof CycleDefSchema>;

/** 装备修正项（明确区分固定值 FLAT 与百分比 PERCENT） */
export const EquipmentModifierSchema = z.object({
  attrKey: z.string().trim().min(1).max(80),
  value: z.number().finite(),
  unit: z.enum(['FLAT', 'PERCENT']),
});
export type EquipmentModifier = z.infer<typeof EquipmentModifierSchema>;

export const EquipmentDefSchema = z.object({
  id: EntityIdSchema,
  name: z.string().trim().min(1).max(120),
  slot: z.string().trim().min(1).max(64),
  modifiers: z.array(EquipmentModifierSchema).default([]),
  /** 可选档位修正（某档位显式配置为空数组 [] 时，会真实覆盖基础 modifiers 为无修正） */
  variants: z.record(z.string(), z.array(EquipmentModifierSchema)).default({}),
});
export type EquipmentDef = z.infer<typeof EquipmentDefSchema>;

/** 冲突裁决来源优先级 */
export const ConflictSourceSchema = z.enum(['manual', 'hard_rule', 'ai_proposal']);
export type ConflictSource = z.infer<typeof ConflictSourceSchema>;

/** 可选加载的 RPG 确定性规则包 */
export const RulePackSchema = z.object({
  id: EntityIdSchema,
  name: z.string().trim().min(1).max(160),
  version: z.string().trim().min(1).max(40).default('1.0.0'),
  description: z.string().default(''),
  attributes: z.array(StatusAttrDefSchema).default([]),
  races: z.array(RaceOverrideSchema).default([]),
  formulas: z.array(FormulaDefSchema).default([]),
  cycles: z.array(CycleDefSchema).default([]),
  equipments: z.array(EquipmentDefSchema).default([]),
  conflictOrder: z
    .array(ConflictSourceSchema)
    .min(1)
    .default(['manual', 'hard_rule', 'ai_proposal']),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type RulePack = z.infer<typeof RulePackSchema>;

/** 叙事/跑团模式可插拔子阶段开关 */
export const NarrativeModulesConfigSchema = z.object({
  enableRuleEngine: z.boolean().default(true),
  enablePrivateMemory: z.boolean().default(false),
  enableDirector: z.boolean().default(false),
  enableNarrator: z.boolean().default(false),
});
export type NarrativeModulesConfig = z.infer<typeof NarrativeModulesConfigSchema>;

/** 分层增量记忆配置（保留最近 N 楼 + 专用总结模型并发补录 + 相关性检索） */
export const SessionMemoryConfigSchema = z.object({
  enabled: z.boolean().default(true),
  /** 保留最近 N 条对话消息原文进入主上下文窗口 */
  recentWindowSize: z.number().int().min(4).max(200).default(16),
  /** 滑出窗口的未总结消息达到该数量时自动触发一轮增量摘要 */
  summaryBatchSize: z.number().int().min(2).max(60).default(6),
  /** 每回合相关性检索最多召回的记忆条数（零命中绝不凑数） */
  retrievalTopK: z.number().int().min(1).max(20).default(5),
  /** 静态前缀区稳定注入的最近阶段摘要条数（保护 Prompt Cache） */
  staticSummaryCount: z.number().int().min(0).max(10).default(3),
  /** 是否在主回合落盘后后台异步并发补录摘要 */
  autoSummarize: z.boolean().default(true),
});
export type SessionMemoryConfig = z.infer<typeof SessionMemoryConfigSchema>;

/** RP 专用 Function Calling 工具配置 */
export const SessionToolConfigSchema = z.object({
  enabled: z.boolean().default(true),
  enableHistorySearch: z.boolean().default(true),
  enableDiceRoll: z.boolean().default(true),
  enableWebSearch: z.boolean().default(false),
  /** 单回合最大工具迭代轮次（防死循环） */
  maxRounds: z.number().int().min(1).max(8).default(4),
  /** 单次工具执行超时时间（毫秒） */
  toolTimeoutMs: z.number().int().min(1000).max(60000).default(12000),
});
export type SessionToolConfig = z.infer<typeof SessionToolConfigSchema>;

export const DEFAULT_SESSION_MEMORY_CONFIG: SessionMemoryConfig = SessionMemoryConfigSchema.parse(
  {},
);

export const DEFAULT_SESSION_TOOL_CONFIG: SessionToolConfig = SessionToolConfigSchema.parse({});

/** 会话配置 */
export const SessionSchema = z.object({
  id: EntityIdSchema,
  title: z.string().trim().min(1).max(200),
  mode: EngineModeSchema.default('quick'),
  isGroup: z.boolean().default(false),
  personaId: EntityIdSchema.nullable().default(null),
  characterIds: z.array(EntityIdSchema).default([]),
  presetId: EntityIdSchema.nullable().default(null),
  rulePackId: EntityIdSchema.nullable().default(null),
  worldbookIds: z.array(EntityIdSchema).default([]),
  uiTemplateId: EntityIdSchema.nullable().default(null),
  activeRouteSlot: ModelRouteSlotSchema.default('chat_slot_1'),
  narrativeConfig: NarrativeModulesConfigSchema.default({
    enableRuleEngine: true,
    enablePrivateMemory: false,
    enableDirector: false,
    enableNarrator: false,
  }),
  memoryConfig: SessionMemoryConfigSchema.optional(),
  toolConfig: SessionToolConfigSchema.optional(),
  activeLeafMessageId: EntityIdSchema.nullable().default(null),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Session = z.infer<typeof SessionSchema>;

/** 单条消息的一个候选回复分支（Swipe） */
export const MessageSwipeSchema = z.object({
  content: z.string(),
  reasoning: z.string().optional(),
  modelId: z.string().optional(),
  createdAt: TimestampSchema,
});
export type MessageSwipe = z.infer<typeof MessageSwipeSchema>;

/** 消息可见性（用于物理级多角色私有记忆隔离） */
export const MessageVisibilitySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('public') }),
  z.object({
    mode: z.literal('private'),
    visibleToCharacterIds: z.array(EntityIdSchema).min(1),
  }),
]);
export type MessageVisibility = z.infer<typeof MessageVisibilitySchema>;

/** 树状多分支消息节点 */
export const MessageSchema = z
  .object({
    id: EntityIdSchema,
    sessionId: EntityIdSchema,
    parentId: EntityIdSchema.nullable().default(null),
    activeChildId: EntityIdSchema.nullable().default(null),
    role: z.enum(['system', 'user', 'assistant', 'tool']),
    speakerCharacterId: EntityIdSchema.nullable().default(null),
    swipes: z.array(MessageSwipeSchema).min(1),
    activeSwipeIndex: z.number().int().nonnegative().default(0),
    visibility: MessageVisibilitySchema.default({ mode: 'public' }),
    statusSnapshot: z.record(z.string(), z.unknown()).nullable().default(null),
    debugTraceId: EntityIdSchema.nullable().default(null),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  })
  .refine((m) => m.activeSwipeIndex < m.swipes.length, {
    message: 'activeSwipeIndex 不能超出 swipes 数组范围',
    path: ['activeSwipeIndex'],
  });
export type Message = z.infer<typeof MessageSchema>;

/** 记忆覆盖的楼层区间（1-based，便于溯源） */
export const MemoryTurnRangeSchema = z.object({
  startFloor: z.number().int().positive(),
  endFloor: z.number().int().positive(),
});
export type MemoryTurnRange = z.infer<typeof MemoryTurnRangeSchema>;

/** 长期记忆 / 阶段摘要（ownerCharacterId 为 null 表示公开记忆，否则为角色私有记忆） */
export const MemorySchema = z.object({
  id: EntityIdSchema,
  sessionId: EntityIdSchema,
  ownerCharacterId: EntityIdSchema.nullable().default(null),
  kind: z.enum(['fact', 'summary']),
  content: z.string().trim().min(1),
  keywords: z.array(z.string().trim().min(1)).default([]),
  sourceMessageIds: z.array(EntityIdSchema).default([]),
  importance: z.number().min(0).max(10).default(5),
  /** 是否钉住在静态长期记忆区（不受动态召回筛选遗漏；未填视为 false） */
  pinned: z.boolean().optional(),
  /** 阶段摘要对应的原文楼层区间 */
  turnRange: MemoryTurnRangeSchema.optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Memory = z.infer<typeof MemorySchema>;

/** 单回合发包与结算调试追踪记录（独立存储、支持按上限裁剪） */
export const TurnTraceMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant', 'tool']),
  content: z.string(),
});

export const TurnTraceAgentLogSchema = z.object({
  agent: z.string().trim().min(1),
  inputSummary: z.string(),
  outputSummary: z.string(),
  latencyMs: z.number().int().nonnegative(),
});

/** 单回合记忆相关性召回溯源记录 */
export const TurnTraceMemoryHitSchema = z.object({
  memoryId: EntityIdSchema,
  kind: z.enum(['fact', 'summary']),
  score: z.number().nonnegative(),
  matchedTerms: z.array(z.string()).default([]),
  excerpt: z.string(),
  ownerCharacterId: EntityIdSchema.nullable().default(null),
});
export type TurnTraceMemoryHit = z.infer<typeof TurnTraceMemoryHitSchema>;

/** 单回合 Function Calling 工具调用追踪记录 */
export const TurnTraceToolCallSchema = z.object({
  callId: z.string().trim().min(1),
  toolName: z.string().trim().min(1),
  argsSummary: z.string(),
  resultSummary: z.string(),
  status: z.enum(['ok', 'error', 'timeout', 'aborted']),
  latencyMs: z.number().int().nonnegative(),
});
export type TurnTraceToolCall = z.infer<typeof TurnTraceToolCallSchema>;

export const TurnTraceSchema = z.object({
  id: EntityIdSchema,
  sessionId: EntityIdSchema,
  messageId: EntityIdSchema.nullable().default(null),
  requestMessages: z.array(TurnTraceMessageSchema).default([]),
  matchedWorldbookEntryIds: z.array(EntityIdSchema).default([]),
  retrievedMemoryHits: z.array(TurnTraceMemoryHitSchema).optional(),
  toolCalls: z.array(TurnTraceToolCallSchema).optional(),
  ruleSettlement: z.record(z.string(), z.unknown()).nullable().default(null),
  agentLogs: z.array(TurnTraceAgentLogSchema).default([]),
  createdAt: TimestampSchema,
});
export type TurnTrace = z.infer<typeof TurnTraceSchema>;
