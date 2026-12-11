import { z } from 'zod';
import {
  BindingScopeSchema,
  EntityIdSchema,
  NarrativePerspectiveSchema,
  TimestampSchema,
} from './common.js';

/** 用户扮演人设 */
export const PersonaSchema = z.object({
  id: EntityIdSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().default(''),
  avatarBlobId: EntityIdSchema.nullable().default(null),
  perspective: NarrativePerspectiveSchema.default('second'),
  isDefault: z.boolean().default(false),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Persona = z.infer<typeof PersonaSchema>;

/** 初始规则状态快照值（仅允许原始标量） */
export const RuleStateScalarSchema = z.union([z.number(), z.string(), z.boolean()]);
export type RuleStateScalar = z.infer<typeof RuleStateScalarSchema>;

/** 角色卡实体（兼容 CharaV2/V3 核心字段 + 跑团扩展字段） */
export const CharacterSchema = z.object({
  id: EntityIdSchema,
  name: z.string().trim().min(1).max(160),
  description: z.string().default(''),
  personality: z.string().default(''),
  scenario: z.string().default(''),
  firstMessage: z.string().default(''),
  alternateGreetings: z.array(z.string()).default([]),
  exampleDialogue: z.string().default(''),
  systemPrompt: z.string().default(''),
  postHistoryInstructions: z.string().default(''),
  creatorNotes: z.string().default(''),
  tags: z.array(z.string().trim().min(1)).default([]),
  avatarBlobId: EntityIdSchema.nullable().default(null),
  /** 关联规则包中的种族 ID（可选） */
  raceId: EntityIdSchema.nullable().default(null),
  /** 角色初始属性/状态快照（可选） */
  initialRuleState: z.record(z.string(), RuleStateScalarSchema).default({}),
  /** 社区扩展字段透传（保持 CharaCard 往返无损） */
  extensions: z.record(z.string(), z.unknown()).default({}),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Character = z.infer<typeof CharacterSchema>;

/** 世界书容器 */
export const WorldbookSchema = z.object({
  id: EntityIdSchema,
  name: z.string().trim().min(1).max(160),
  description: z.string().default(''),
  scope: BindingScopeSchema.default('global'),
  boundTargetId: EntityIdSchema.nullable().default(null),
  enabled: z.boolean().default(true),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Worldbook = z.infer<typeof WorldbookSchema>;

/** 世界书条目插入位置 */
export const WorldbookPositionSchema = z.enum([
  'before_system',
  'after_system',
  'before_char',
  'after_char',
  'at_depth',
]);
export type WorldbookPosition = z.infer<typeof WorldbookPositionSchema>;

/** 世界书词条 */
export const WorldbookEntrySchema = z.object({
  id: EntityIdSchema,
  worldbookId: EntityIdSchema,
  title: z.string().trim().min(1).max(160),
  keys: z.array(z.string()).default([]),
  secondaryKeys: z.array(z.string()).default([]),
  useRegex: z.boolean().default(false),
  caseSensitive: z.boolean().default(false),
  constant: z.boolean().default(false),
  selective: z.boolean().default(false),
  content: z.string().default(''),
  position: WorldbookPositionSchema.default('after_char'),
  depth: z.number().int().nonnegative().max(100).default(4),
  order: z.number().int().default(100),
  probability: z.number().min(0).max(100).default(100),
  enabled: z.boolean().default(true),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type WorldbookEntry = z.infer<typeof WorldbookEntrySchema>;

/** 模块化预设容器 */
export const PresetSchema = z.object({
  id: EntityIdSchema,
  name: z.string().trim().min(1).max(160),
  description: z.string().default(''),
  isBuiltin: z.boolean().default(false),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Preset = z.infer<typeof PresetSchema>;

/** 预设模块注入类型 */
export const PresetInjectionKindSchema = z.enum([
  'static',
  'placeholder_worldbook',
  'placeholder_char',
  'placeholder_persona',
  'placeholder_memory',
  'placeholder_history',
]);
export type PresetInjectionKind = z.infer<typeof PresetInjectionKindSchema>;

/** 模块化预设中的单个 Prompt 块 */
export const PresetModuleSchema = z.object({
  id: EntityIdSchema,
  presetId: EntityIdSchema,
  identifier: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(160),
  role: z.enum(['system', 'user', 'assistant']).default('system'),
  content: z.string().default(''),
  injectionKind: PresetInjectionKindSchema.default('static'),
  /** 标记为不可裁剪的高优先级块（如输出格式/协议约束） */
  pinned: z.boolean().default(false),
  enabled: z.boolean().default(true),
  order: z.number().int().default(0),
});
export type PresetModule = z.infer<typeof PresetModuleSchema>;

/** 正则替换阶段 */
export const RegexStageSchema = z.enum(['input', 'output', 'display']);
export type RegexStage = z.infer<typeof RegexStageSchema>;

/** 三阶段正则规则 */
export const RegexRuleSchema = z.object({
  id: EntityIdSchema,
  name: z.string().trim().min(1).max(160),
  pattern: z.string().min(1),
  replacement: z.string().default(''),
  flags: z
    .string()
    .regex(/^[gimsuy]*$/, '仅允许合法的 JS 正则标志位')
    .default('g'),
  stage: RegexStageSchema,
  scope: BindingScopeSchema.default('global'),
  boundTargetId: EntityIdSchema.nullable().default(null),
  order: z.number().int().default(0),
  enabled: z.boolean().default(true),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type RegexRule = z.infer<typeof RegexRuleSchema>;

/** 沙箱动态 UI 状态栏模板 */
export const UiTemplateSchema = z.object({
  id: EntityIdSchema,
  name: z.string().trim().min(1).max(160),
  description: z.string().default(''),
  scope: BindingScopeSchema.default('global'),
  boundTargetId: EntityIdSchema.nullable().default(null),
  html: z.string().default(''),
  css: z.string().default(''),
  js: z.string().default(''),
  variableSchema: z.record(z.string(), z.unknown()).default({}),
  enabled: z.boolean().default(true),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type UiTemplate = z.infer<typeof UiTemplateSchema>;
