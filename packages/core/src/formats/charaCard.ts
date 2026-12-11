import type { Character, RegexRule, Worldbook, WorldbookEntry } from '../types/index.js';
import { CharacterSchema } from '../types/index.js';
import {
  createMinimalPng,
  decodeBase64ToUtf8,
  encodeUtf8ToBase64,
  isPngBytes,
  readPngTextEntries,
  writePngTextEntries,
} from './pngChunks.js';
import { exportRegexRulesToSillyTavern, importRegexRules } from './regexFormat.js';
import { exportWorldbookToCharacterBook, importWorldbook } from './worldbookFormat.js';

export type CharaCardSpecVersion = 'v1' | 'v2' | 'v3';

export interface CharaImportOptions {
  readonly idGenerator?: () => string;
  readonly now?: number;
}

export interface ImportedCharacterBundle {
  readonly character: Character;
  readonly specVersion: CharaCardSpecVersion;
  readonly embeddedWorldbook?: {
    readonly worldbook: Worldbook;
    readonly entries: WorldbookEntry[];
  };
  readonly embeddedRegexRules: RegexRule[];
}

export interface CharaExportOptions {
  readonly spec?: 'v2' | 'v3';
  readonly worldbook?: {
    readonly worldbook: Worldbook;
    readonly entries: readonly WorldbookEntry[];
  };
  readonly regexRules?: readonly RegexRule[];
}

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

function str(rec: Record<string, unknown>, key: string): string {
  const v = rec[key];
  return typeof v === 'string' ? v : '';
}

function strArray(rec: Record<string, unknown>, key: string, trimNonEmpty = false): string[] {
  const v = rec[key];
  if (!Array.isArray(v)) return [];
  const mapped = v.filter((item): item is string => typeof item === 'string');
  return trimNonEmpty ? mapped.map((s) => s.trim()).filter((s) => s.length > 0) : mapped;
}

function detectSpec(root: Record<string, unknown>): {
  specVersion: CharaCardSpecVersion;
  data: Record<string, unknown>;
} {
  const spec = root['spec'];
  const dataObj = asRecord(root['data']);
  if (spec === 'chara_card_v3' && dataObj) {
    return { specVersion: 'v3', data: dataObj };
  }
  if (spec === 'chara_card_v2' && dataObj) {
    return { specVersion: 'v2', data: dataObj };
  }
  if (dataObj && typeof dataObj['name'] === 'string') {
    return { specVersion: 'v2', data: dataObj };
  }
  return { specVersion: 'v1', data: root };
}

/**
 * 解析 CharaCard V1 / V2 / V3 JSON（字符串或对象），
 * 自动提取角色实体、内嵌 character_book（世界书）及 extensions.regex_scripts（正则）。
 */
export function importCharacterFromJson(
  input: string | Record<string, unknown>,
  options: CharaImportOptions = {},
): ImportedCharacterBundle {
  const raw: unknown = typeof input === 'string' ? JSON.parse(input) : input;
  const root = asRecord(raw);
  if (!root) {
    throw new Error('角色卡 JSON 根节点必须为对象');
  }

  const now = options.now ?? Date.now();
  const nextId = options.idGenerator ?? (() => defaultId('char'));
  const { specVersion, data } = detectSpec(root);

  const name = str(data, 'name').trim();
  if (!name) {
    throw new Error('角色卡缺少有效的 name 字段');
  }

  const rawExt = asRecord(data['extensions']) ?? {};
  const extensions: Record<string, unknown> = { ...rawExt };

  // 透传 V2/V3 辅助元信息以保证导入后再导出往返无损
  const metaKeys = ['creator', 'character_version', 'nickname', 'group_only_greetings', 'assets'];
  const preservedMeta: Record<string, unknown> = {};
  for (const key of metaKeys) {
    if (data[key] !== undefined) {
      preservedMeta[key] = data[key];
    }
  }
  if (Object.keys(preservedMeta).length > 0) {
    extensions['__charaMeta'] = preservedMeta;
  }

  const charId = nextId();
  const character = CharacterSchema.parse({
    id: charId,
    name: name.slice(0, 160),
    description: str(data, 'description'),
    personality: str(data, 'personality'),
    scenario: str(data, 'scenario'),
    firstMessage: str(data, 'first_mes'),
    alternateGreetings: strArray(data, 'alternate_greetings'),
    exampleDialogue: str(data, 'mes_example'),
    systemPrompt: str(data, 'system_prompt'),
    postHistoryInstructions: str(data, 'post_history_instructions'),
    creatorNotes: str(data, 'creator_notes'),
    tags: strArray(data, 'tags', true),
    avatarBlobId: null,
    raceId: null,
    initialRuleState: {},
    extensions,
    createdAt: now,
    updatedAt: now,
  });

  // 提取内嵌 character_book
  let embeddedWorldbook: ImportedCharacterBundle['embeddedWorldbook'];
  const rawBook = data['character_book'];
  if (asRecord(rawBook)) {
    const imported = importWorldbook(rawBook, {
      idGenerator: options.idGenerator,
      now,
      fallbackName: `${character.name} 的设定书`,
      scope: 'character',
      boundTargetId: charId,
    });
    embeddedWorldbook = {
      worldbook: imported.worldbook,
      entries: imported.entries,
    };
  }

  // 提取内嵌 extensions.regex_scripts
  let embeddedRegexRules: RegexRule[] = [];
  const rawRegex = rawExt['regex_scripts'];
  if (Array.isArray(rawRegex) && rawRegex.length > 0) {
    const importedRegex = importRegexRules(rawRegex, {
      idGenerator: options.idGenerator,
      now,
      scope: 'character',
      boundTargetId: charId,
    });
    embeddedRegexRules = importedRegex.rules;
  }

  return {
    character,
    specVersion,
    ...(embeddedWorldbook ? { embeddedWorldbook } : {}),
    embeddedRegexRules,
  };
}

/**
 * 从酒馆 .png 角色卡提取并解析角色数据（V3 优先读取 ccv3 chunk，回退 chara chunk）。
 */
export function importCharacterFromPng(
  pngBytes: Uint8Array,
  options: CharaImportOptions = {},
): ImportedCharacterBundle {
  if (!isPngBytes(pngBytes)) {
    throw new Error('输入文件不是合法的 PNG 图像');
  }

  const entries = readPngTextEntries(pngBytes);
  const ccv3Entry = entries.find((e) => e.keyword.toLowerCase() === 'ccv3');
  const charaEntry = entries.find((e) => e.keyword.toLowerCase() === 'chara');
  const target = ccv3Entry ?? charaEntry;

  if (!target) {
    throw new Error('PNG 中未找到角色卡元数据（缺少 ccv3 或 chara 文本块）');
  }

  const jsonText = decodeBase64ToUtf8(target.text);
  return importCharacterFromJson(jsonText, options);
}

/** 导出角色卡为 CharaCard V2（默认）或 V3 JSON 对象 */
export function exportCharacterToJson(
  character: Character,
  options: CharaExportOptions = {},
): Record<string, unknown> {
  const spec = options.spec ?? 'v2';
  const extensionsCopy: Record<string, unknown> = { ...character.extensions };
  const preservedMeta = asRecord(extensionsCopy['__charaMeta']) ?? {};
  delete extensionsCopy['__charaMeta'];

  if (options.regexRules && options.regexRules.length > 0) {
    extensionsCopy['regex_scripts'] = exportRegexRulesToSillyTavern(options.regexRules);
  }

  const data: Record<string, unknown> = {
    name: character.name,
    description: character.description,
    personality: character.personality,
    scenario: character.scenario,
    first_mes: character.firstMessage,
    mes_example: character.exampleDialogue,
    creator_notes: character.creatorNotes,
    system_prompt: character.systemPrompt,
    post_history_instructions: character.postHistoryInstructions,
    alternate_greetings: [...character.alternateGreetings],
    tags: [...character.tags],
    creator: typeof preservedMeta['creator'] === 'string' ? preservedMeta['creator'] : '',
    character_version:
      typeof preservedMeta['character_version'] === 'string'
        ? preservedMeta['character_version']
        : '1.0',
    extensions: extensionsCopy,
  };

  if (options.worldbook) {
    data['character_book'] = exportWorldbookToCharacterBook(
      options.worldbook.worldbook,
      options.worldbook.entries,
    );
  }

  if (spec === 'v3') {
    if (typeof preservedMeta['nickname'] === 'string') {
      data['nickname'] = preservedMeta['nickname'];
    }
    if (Array.isArray(preservedMeta['group_only_greetings'])) {
      data['group_only_greetings'] = preservedMeta['group_only_greetings'];
    }
    if (Array.isArray(preservedMeta['assets'])) {
      data['assets'] = preservedMeta['assets'];
    }
    data['creation_date'] = Math.floor(character.createdAt / 1000);
    data['modification_date'] = Math.floor(character.updatedAt / 1000);

    return {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data,
    };
  }

  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data,
  };
}

/**
 * 导出角色卡为标准 .png 字节流。
 * 未传入基础封面图时自动使用 1x1 透明合法 PNG。
 * V3 导出时同时写入 ccv3 与向下兼容的 chara(V2) 块，最大化社区客户端兼容性。
 */
export function exportCharacterToPng(
  character: Character,
  basePngBytes?: Uint8Array,
  options: CharaExportOptions = {},
): Uint8Array {
  const pngSource = basePngBytes ?? createMinimalPng();
  const spec = options.spec ?? 'v2';

  if (spec === 'v3') {
    const v3Json = JSON.stringify(exportCharacterToJson(character, { ...options, spec: 'v3' }));
    const v2Json = JSON.stringify(exportCharacterToJson(character, { ...options, spec: 'v2' }));
    return writePngTextEntries(pngSource, [
      { keyword: 'ccv3', text: encodeUtf8ToBase64(v3Json) },
      { keyword: 'chara', text: encodeUtf8ToBase64(v2Json) },
    ]);
  }

  const v2Json = JSON.stringify(exportCharacterToJson(character, { ...options, spec: 'v2' }));
  return writePngTextEntries(pngSource, [{ keyword: 'chara', text: encodeUtf8ToBase64(v2Json) }]);
}
