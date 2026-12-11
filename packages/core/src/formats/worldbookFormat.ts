import { z } from 'zod';
import type { BindingScope, Worldbook, WorldbookEntry, WorldbookPosition } from '../types/index.js';
import { WorldbookEntrySchema, WorldbookSchema } from '../types/index.js';

export const STORYWEAVE_WORLDBOOK_FORMAT = 'storyweave.worldbook.v1' as const;

export interface WorldbookImportOptions {
  readonly idGenerator?: () => string;
  readonly now?: number;
  readonly fallbackName?: string;
  readonly scope?: BindingScope;
  readonly boundTargetId?: string | null;
}

export interface ImportedWorldbookBundle {
  readonly worldbook: Worldbook;
  readonly entries: WorldbookEntry[];
  readonly sourceFormat: 'storyweave' | 'sillytavern';
}

export interface StoryWeaveWorldbookExport {
  readonly format: typeof STORYWEAVE_WORLDBOOK_FORMAT;
  readonly worldbook: Worldbook;
  readonly entries: WorldbookEntry[];
}

export interface SillyTavernWorldInfoEntry {
  uid: number;
  key: string[];
  keysecondary: string[];
  comment: string;
  content: string;
  constant: boolean;
  selective: boolean;
  order: number;
  position: number;
  disable: boolean;
  probability: number;
  useProbability: boolean;
  depth: number;
  caseSensitive: boolean;
  useRegex: boolean;
}

export interface SillyTavernWorldInfoExport {
  name: string;
  description: string;
  entries: Record<string, SillyTavernWorldInfoEntry>;
}

const NativeWorldbookBundleSchema = z.object({
  format: z.literal(STORYWEAVE_WORLDBOOK_FORMAT),
  worldbook: WorldbookSchema,
  entries: z.array(WorldbookEntrySchema),
});

let fallbackCounter = 0;
function defaultId(prefix: string): string {
  fallbackCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${fallbackCounter.toString(36)}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string') return val;
  }
  return '';
}

function readStringArray(obj: Record<string, unknown>, ...keys: string[]): string[] {
  for (const key of keys) {
    const val = obj[key];
    if (Array.isArray(val)) {
      return val.map((item) => String(item).trim()).filter((item) => item.length > 0);
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      return val
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    }
  }
  return [];
}

function readBoolean(obj: Record<string, unknown>, fallback: boolean, ...keys: string[]): boolean {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'boolean') return val;
  }
  return fallback;
}

function readNumber(obj: Record<string, unknown>, fallback: number, ...keys: string[]): number {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val))) {
      return Number(val);
    }
  }
  return fallback;
}

/** 映射酒馆数字/字符串 position 到标准 WorldbookPosition */
export function mapExternalPositionToWorldbook(rawPosition: unknown): WorldbookPosition {
  if (typeof rawPosition === 'string') {
    const normalized = rawPosition.trim().toLowerCase();
    if (normalized === 'before_system') return 'before_system';
    if (normalized === 'after_system') return 'after_system';
    if (normalized === 'before_char') return 'before_char';
    if (normalized === 'after_char') return 'after_char';
    if (normalized === 'at_depth' || normalized === 'depth') return 'at_depth';
  }
  if (typeof rawPosition === 'number') {
    switch (rawPosition) {
      case 0:
        return 'before_char';
      case 1:
        return 'after_char';
      case 5:
        return 'before_system';
      case 6:
        return 'after_system';
      case 2:
      case 3:
      case 4:
        return 'at_depth';
      default:
        return 'after_char';
    }
  }
  return 'after_char';
}

function mapWorldbookPositionToStNumber(position: WorldbookPosition): number {
  switch (position) {
    case 'before_char':
      return 0;
    case 'after_char':
      return 1;
    case 'at_depth':
      return 4;
    case 'before_system':
      return 5;
    case 'after_system':
      return 6;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 导入世界书（自动识别 StoryWeave 原生格式、SillyTavern World Info 对象/数组格式、CharaCard character_book 格式）。
 */
export function importWorldbook(
  input: unknown,
  options: WorldbookImportOptions = {},
): ImportedWorldbookBundle {
  const raw = typeof input === 'string' ? (JSON.parse(input) as unknown) : input;
  const now = options.now ?? Date.now();
  const nextId = options.idGenerator ?? (() => defaultId('wb'));

  // 1. 优先匹配 StoryWeave 原生格式
  const nativeParsed = NativeWorldbookBundleSchema.safeParse(raw);
  if (nativeParsed.success) {
    const wbId = nextId();
    const worldbook = WorldbookSchema.parse({
      ...nativeParsed.data.worldbook,
      id: wbId,
      scope: options.scope ?? nativeParsed.data.worldbook.scope,
      boundTargetId:
        options.boundTargetId !== undefined
          ? options.boundTargetId
          : nativeParsed.data.worldbook.boundTargetId,
      updatedAt: now,
    });
    const entries = nativeParsed.data.entries.map((entry) =>
      WorldbookEntrySchema.parse({
        ...entry,
        id: nextId(),
        worldbookId: wbId,
        updatedAt: now,
      }),
    );
    return { worldbook, entries, sourceFormat: 'storyweave' };
  }

  // 2. 兼容 SillyTavern / CharaCard character_book 格式
  const obj = asRecord(raw);
  if (!obj) {
    throw new Error('世界书 JSON 根节点必须为对象');
  }

  const rawEntries = obj['entries'];
  let entryList: unknown[] = [];
  if (Array.isArray(rawEntries)) {
    entryList = rawEntries;
  } else {
    const entryMap = asRecord(rawEntries);
    if (entryMap) {
      entryList = Object.values(entryMap);
    } else {
      throw new Error('世界书缺少合法的 entries 字段（需为数组或键值映射）');
    }
  }

  const wbId = nextId();
  const name = readString(obj, 'name', 'title').trim() || options.fallbackName || '导入的世界书';
  const description = readString(obj, 'description');

  const worldbook = WorldbookSchema.parse({
    id: wbId,
    name: name.slice(0, 160),
    description,
    scope: options.scope ?? 'global',
    boundTargetId: options.boundTargetId ?? null,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  });

  const entries: WorldbookEntry[] = [];
  entryList.forEach((item, index) => {
    const rec = asRecord(item);
    if (!rec) return;

    const extensions = asRecord(rec['extensions']);
    const keys = readStringArray(rec, 'keys', 'key');
    const secondaryKeys = readStringArray(rec, 'secondary_keys', 'secondaryKeys', 'keysecondary');
    const title =
      readString(rec, 'title', 'comment', 'name').trim() || keys[0] || `词条 ${index + 1}`;
    const content = readString(rec, 'content');

    // CharaCard V2 扩展把数字 position/depth/probability 放在 extensions 中，此处做统一兼容
    const rawPos =
      extensions?.['position'] !== undefined ? extensions['position'] : rec['position'];
    const position = mapExternalPositionToWorldbook(rawPos);
    const depth = clamp(
      Math.round(readNumber(extensions ?? {}, readNumber(rec, 4, 'depth'), 'depth')),
      0,
      100,
    );
    const order = Math.round(readNumber(rec, 100, 'order', 'insertion_order', 'priority'));
    const useProbability = readBoolean(
      extensions ?? {},
      readBoolean(rec, true, 'useProbability'),
      'useProbability',
    );
    const rawProb = readNumber(
      extensions ?? {},
      readNumber(rec, 100, 'probability'),
      'probability',
    );
    const probability = useProbability ? clamp(rawProb, 0, 100) : 100;

    const disabledFlag = readBoolean(rec, false, 'disable', 'disabled');
    const enabled = typeof rec['enabled'] === 'boolean' ? Boolean(rec['enabled']) : !disabledFlag;

    entries.push(
      WorldbookEntrySchema.parse({
        id: nextId(),
        worldbookId: wbId,
        title: title.slice(0, 160),
        keys,
        secondaryKeys,
        useRegex: readBoolean(
          extensions ?? {},
          readBoolean(rec, false, 'useRegex', 'use_regex'),
          'use_regex',
          'useRegex',
        ),
        caseSensitive: readBoolean(
          extensions ?? {},
          readBoolean(rec, false, 'caseSensitive', 'case_sensitive'),
          'case_sensitive',
          'caseSensitive',
        ),
        constant: readBoolean(rec, false, 'constant'),
        selective: readBoolean(rec, secondaryKeys.length > 0, 'selective'),
        content,
        position,
        depth,
        order,
        probability,
        enabled,
        createdAt: now,
        updatedAt: now,
      }),
    );
  });

  return { worldbook, entries, sourceFormat: 'sillytavern' };
}

/** 导出为 StoryWeave 原生无损格式 */
export function exportWorldbookNative(
  worldbook: Worldbook,
  entries: readonly WorldbookEntry[],
): StoryWeaveWorldbookExport {
  return {
    format: STORYWEAVE_WORLDBOOK_FORMAT,
    worldbook,
    entries: [...entries],
  };
}

/** 导出为 SillyTavern 兼容 World Info JSON */
export function exportWorldbookToSillyTavern(
  worldbook: Worldbook,
  entries: readonly WorldbookEntry[],
): SillyTavernWorldInfoExport {
  const mapped: Record<string, SillyTavernWorldInfoEntry> = {};
  entries.forEach((entry, index) => {
    mapped[String(index)] = {
      uid: index,
      key: [...entry.keys],
      keysecondary: [...entry.secondaryKeys],
      comment: entry.title,
      content: entry.content,
      constant: entry.constant,
      selective: entry.selective,
      order: entry.order,
      position: mapWorldbookPositionToStNumber(entry.position),
      disable: !entry.enabled,
      probability: entry.probability,
      useProbability: entry.probability < 100,
      depth: entry.depth,
      caseSensitive: entry.caseSensitive,
      useRegex: entry.useRegex,
    };
  });

  return {
    name: worldbook.name,
    description: worldbook.description,
    entries: mapped,
  };
}

/** 导出为 CharaCard V2/V3 规范的 character_book 结构 */
export function exportWorldbookToCharacterBook(
  worldbook: Worldbook,
  entries: readonly WorldbookEntry[],
): Record<string, unknown> {
  return {
    name: worldbook.name,
    description: worldbook.description,
    extensions: {},
    entries: entries.map((entry, idx) => ({
      id: idx,
      keys: [...entry.keys],
      secondary_keys: [...entry.secondaryKeys],
      comment: entry.title,
      content: entry.content,
      constant: entry.constant,
      selective: entry.selective,
      insertion_order: entry.order,
      enabled: entry.enabled,
      position: entry.position === 'before_char' ? 'before_char' : 'after_char',
      use_regex: entry.useRegex,
      case_sensitive: entry.caseSensitive,
      extensions: {
        position: mapWorldbookPositionToStNumber(entry.position),
        depth: entry.depth,
        probability: entry.probability,
        useProbability: entry.probability < 100,
      },
    })),
  };
}
