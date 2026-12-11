import { z } from 'zod';

/** 通用实体主键标识 */
export const EntityIdSchema = z.string().trim().min(1).max(128);
export type EntityId = z.infer<typeof EntityIdSchema>;

/** 毫秒级 Unix 时间戳 */
export const TimestampSchema = z.number().int().nonnegative();
export type Timestamp = z.infer<typeof TimestampSchema>;

/**
 * 双轨回合引擎模式：
 * - quick：轻聊模式（标准多轮 messages 吃满 Prompt Cache）
 * - narrative：叙事/跑团模式（启用确定性规则引擎与多角色私有记忆隔离）
 */
export const EngineModeSchema = z.enum(['quick', 'narrative']);
export type EngineMode = z.infer<typeof EngineModeSchema>;

/** 支持的视觉主题调色板 ID（承接 StoryWeave 6 套混色主题体系） */
export const ThemePaletteIdSchema = z.enum(['mono', 'teal', 'sky', 'gold', 'magenta', 'midnight']);
export type ThemePaletteId = z.infer<typeof ThemePaletteIdSchema>;

/** 叙事人称视角 */
export const NarrativePerspectiveSchema = z.enum(['first', 'second', 'third']);
export type NarrativePerspective = z.infer<typeof NarrativePerspectiveSchema>;

/** 实体作用域（世界书 / 正则 / UI 模板通用） */
export const BindingScopeSchema = z.enum(['global', 'character', 'session']);
export type BindingScope = z.infer<typeof BindingScopeSchema>;

/** Token 用量归属分类 */
export const UsageCategorySchema = z.enum(['chat', 'memory', 'rule_agent', 'studio']);
export type UsageCategory = z.infer<typeof UsageCategorySchema>;

/**
 * 平台无关的取消信号接口，与浏览器/Node 原生 AbortSignal 结构兼容，
 * 确保 packages/core 不引入 DOM 或 Node 类型依赖。
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}
