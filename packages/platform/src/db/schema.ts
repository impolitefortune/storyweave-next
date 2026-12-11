import {
  CharacterSchema,
  MemorySchema,
  MessageSchema,
  ModelRouteSchema,
  PersonaSchema,
  PresetModuleSchema,
  PresetSchema,
  ProviderSchema,
  RegexRuleSchema,
  RulePackSchema,
  SessionSchema,
  TurnTraceSchema,
  UiTemplateSchema,
  UsageLogSchema,
  WorldbookEntrySchema,
  WorldbookSchema,
} from '@storyweave/core';
import type { ZodTypeAny } from 'zod';
import type { TableName } from '../contracts.js';

export const SCHEMA_VERSION = 1;

export const TABLE_NAMES: readonly TableName[] = [
  'personas',
  'providers',
  'model_routes',
  'characters',
  'worldbooks',
  'worldbook_entries',
  'presets',
  'preset_modules',
  'regex_rules',
  'ui_templates',
  'rule_packs',
  'sessions',
  'messages',
  'memories',
  'turn_traces',
  'usage_logs',
] as const;

export const TABLE_SCHEMAS: Record<TableName, ZodTypeAny> = {
  personas: PersonaSchema,
  providers: ProviderSchema,
  model_routes: ModelRouteSchema,
  characters: CharacterSchema,
  worldbooks: WorldbookSchema,
  worldbook_entries: WorldbookEntrySchema,
  presets: PresetSchema,
  preset_modules: PresetModuleSchema,
  regex_rules: RegexRuleSchema,
  ui_templates: UiTemplateSchema,
  rule_packs: RulePackSchema,
  sessions: SessionSchema,
  messages: MessageSchema,
  memories: MemorySchema,
  turn_traces: TurnTraceSchema,
  usage_logs: UsageLogSchema,
};

export type CascadeAction = 'CASCADE' | 'SET_NULL';

export interface ForeignKeyRule {
  readonly childTable: TableName;
  readonly field: string;
  readonly parentTable: TableName;
  readonly onDelete: CascadeAction;
}

/** 唯一声明式外键与级联规则真源，同时驱动 IndexedDB / Memory / SQLite 三端一致行为 */
export const FOREIGN_KEY_RULES: readonly ForeignKeyRule[] = [
  {
    childTable: 'model_routes',
    field: 'providerId',
    parentTable: 'providers',
    onDelete: 'CASCADE',
  },
  {
    childTable: 'worldbook_entries',
    field: 'worldbookId',
    parentTable: 'worldbooks',
    onDelete: 'CASCADE',
  },
  {
    childTable: 'preset_modules',
    field: 'presetId',
    parentTable: 'presets',
    onDelete: 'CASCADE',
  },
  { childTable: 'sessions', field: 'personaId', parentTable: 'personas', onDelete: 'SET_NULL' },
  { childTable: 'sessions', field: 'presetId', parentTable: 'presets', onDelete: 'SET_NULL' },
  { childTable: 'sessions', field: 'rulePackId', parentTable: 'rule_packs', onDelete: 'SET_NULL' },
  {
    childTable: 'sessions',
    field: 'uiTemplateId',
    parentTable: 'ui_templates',
    onDelete: 'SET_NULL',
  },
  { childTable: 'messages', field: 'sessionId', parentTable: 'sessions', onDelete: 'CASCADE' },
  { childTable: 'messages', field: 'parentId', parentTable: 'messages', onDelete: 'SET_NULL' },
  { childTable: 'messages', field: 'activeChildId', parentTable: 'messages', onDelete: 'SET_NULL' },
  { childTable: 'memories', field: 'sessionId', parentTable: 'sessions', onDelete: 'CASCADE' },
  { childTable: 'turn_traces', field: 'sessionId', parentTable: 'sessions', onDelete: 'CASCADE' },
  { childTable: 'usage_logs', field: 'sessionId', parentTable: 'sessions', onDelete: 'SET_NULL' },
] as const;

/** 每张表需要建立的常用查询索引字段（供 IndexedDB onupgradeneeded 使用） */
export const TABLE_INDEXES: Partial<Record<TableName, readonly string[]>> = {
  model_routes: ['slot', 'providerId'],
  worldbook_entries: ['worldbookId'],
  preset_modules: ['presetId'],
  messages: ['sessionId', 'parentId', 'createdAt'],
  memories: ['sessionId', 'ownerCharacterId'],
  turn_traces: ['sessionId', 'createdAt'],
  usage_logs: ['sessionId', 'providerId', 'category', 'createdAt'],
};

/**
 * 计算与给定表集合相关的所有潜在外键父/子表：
 * - 写入需要读取父表以校验外键存在性；
 * - 删除需要递归读写子表以执行 CASCADE / SET_NULL。
 */
export function expandRelatedTables(tables: readonly TableName[]): TableName[] {
  const result = new Set<TableName>(tables);
  let changed = true;
  while (changed) {
    changed = false;
    for (const rule of FOREIGN_KEY_RULES) {
      if (result.has(rule.childTable) && !result.has(rule.parentTable)) {
        result.add(rule.parentTable);
        changed = true;
      }
      if (result.has(rule.parentTable) && !result.has(rule.childTable)) {
        result.add(rule.childTable);
        changed = true;
      }
    }
  }
  return [...result];
}

export interface SqliteMigration {
  readonly version: number;
  readonly description: string;
  readonly statements: readonly string[];
}

/** 规范化 SQLite 迁移脚本（PRAGMA foreign_keys = ON + 全部 16 张强外键表与复合索引） */
export const SQLITE_MIGRATIONS: readonly SqliteMigration[] = [
  {
    version: 1,
    description: '初始化 16 张核心规范表、外键级联约束与高频复合索引',
    statements: [
      'PRAGMA foreign_keys = ON;',
      `CREATE TABLE IF NOT EXISTS personas (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        protocol TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS model_routes (
        id TEXT PRIMARY KEY,
        slot TEXT NOT NULL UNIQUE,
        provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
        data_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS characters (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS worldbooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        scope TEXT NOT NULL,
        bound_target_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS worldbook_entries (
        id TEXT PRIMARY KEY,
        worldbook_id TEXT NOT NULL REFERENCES worldbooks(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 100,
        enabled INTEGER NOT NULL DEFAULT 1,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_builtin INTEGER NOT NULL DEFAULT 0,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS preset_modules (
        id TEXT PRIMARY KEY,
        preset_id TEXT NOT NULL REFERENCES presets(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        data_json TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS regex_rules (
        id TEXT PRIMARY KEY,
        stage TEXT NOT NULL,
        scope TEXT NOT NULL,
        bound_target_id TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS ui_templates (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        bound_target_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS rule_packs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        mode TEXT NOT NULL,
        persona_id TEXT REFERENCES personas(id) ON DELETE SET NULL,
        preset_id TEXT REFERENCES presets(id) ON DELETE SET NULL,
        rule_pack_id TEXT REFERENCES rule_packs(id) ON DELETE SET NULL,
        ui_template_id TEXT REFERENCES ui_templates(id) ON DELETE SET NULL,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        parent_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
        active_child_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
        role TEXT NOT NULL,
        speaker_character_id TEXT,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        owner_character_id TEXT,
        kind TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS turn_traces (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        message_id TEXT,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS usage_logs (
        id TEXT PRIMARY KEY,
        session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
        provider_id TEXT NOT NULL,
        category TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );`,
      'CREATE INDEX IF NOT EXISTS idx_wb_entries_wb ON worldbook_entries(worldbook_id, sort_order);',
      'CREATE INDEX IF NOT EXISTS idx_preset_modules_preset ON preset_modules(preset_id, sort_order);',
      'CREATE INDEX IF NOT EXISTS idx_messages_session_time ON messages(session_id, created_at);',
      'CREATE INDEX IF NOT EXISTS idx_messages_parent ON messages(session_id, parent_id);',
      'CREATE INDEX IF NOT EXISTS idx_memories_session_owner ON memories(session_id, owner_character_id);',
      'CREATE INDEX IF NOT EXISTS idx_turn_traces_session_time ON turn_traces(session_id, created_at DESC);',
      'CREATE INDEX IF NOT EXISTS idx_usage_logs_cat_time ON usage_logs(category, created_at DESC);',
    ],
  },
];
