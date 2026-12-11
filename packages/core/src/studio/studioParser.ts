import {
  CharacterSchema,
  WorldbookEntrySchema,
  WorldbookSchema,
  type WorldbookEntry,
  type WorldbookPosition,
} from '../types/index.js';
import {
  asFiniteNumber,
  asScope,
  asString,
  asStringList,
  asTrimmedNonEmpty,
  isRecord,
  parseRulePackAsset,
  parseUiTemplateAsset,
} from './studioRuleParser.js';
import { defaultStudioIdFactory, type StudioIdOptions } from './studioStarters.js';
import type { StudioAssetKind, StudioMaterializedAsset, StudioParseResult } from './studioTypes.js';

function asPosition(v: unknown): WorldbookPosition {
  if (
    v === 'before_system' ||
    v === 'after_system' ||
    v === 'before_char' ||
    v === 'after_char' ||
    v === 'at_depth'
  ) {
    return v;
  }
  return 'after_char';
}

/** 扫描文本中首个平衡 JSON 对象字符串（正确忽略引号内括号与转义符） */
function scanBalancedJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

/** 从 LLM 输出中稳健提取 JSON 对象字符串（兼容代码块围栏、裸 JSON 与前后解释文本） */
export function extractJsonObject(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = fenceRegex.exec(trimmed);
  while (match !== null) {
    const inner = match[1]?.trim() ?? '';
    const candidate = scanBalancedJsonObject(inner);
    if (candidate) {
      try {
        const parsed: unknown = JSON.parse(candidate);
        if (isRecord(parsed)) return candidate;
      } catch {
        // 继续尝试下一个代码块或全文扫描
      }
    }
    match = fenceRegex.exec(trimmed);
  }

  return scanBalancedJsonObject(trimmed);
}

function parseCharacterAsset(
  raw: Record<string, unknown>,
  now: number,
  makeId: (prefix: string) => string,
  warnings: string[],
): StudioMaterializedAsset {
  const name = asTrimmedNonEmpty(raw.name, '');
  if (!name) throw new Error('角色卡缺少有效的 name 名称字段');

  const initialRuleState: Record<string, number | string | boolean> = {};
  if (isRecord(raw.initialRuleState)) {
    for (const [k, v] of Object.entries(raw.initialRuleState)) {
      if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') {
        initialRuleState[k] = v;
      }
    }
  }

  const firstMessage = asString(raw.firstMessage).trim();
  if (!firstMessage) {
    warnings.push('角色未提供首条开场白（firstMessage），开玩后需由玩家主动发起首轮对话。');
  }

  const character = CharacterSchema.parse({
    id: makeId('char'),
    name,
    description: asString(raw.description),
    personality: asString(raw.personality),
    scenario: asString(raw.scenario),
    firstMessage,
    alternateGreetings: asStringList(raw.alternateGreetings),
    exampleDialogue: asString(raw.exampleDialogue),
    systemPrompt: asString(raw.systemPrompt),
    postHistoryInstructions: asString(raw.postHistoryInstructions),
    creatorNotes: asString(raw.creatorNotes),
    tags: asStringList(raw.tags),
    avatarBlobId: null,
    raceId: typeof raw.raceId === 'string' && raw.raceId.trim() ? raw.raceId.trim() : null,
    initialRuleState,
    extensions: isRecord(raw.extensions) ? raw.extensions : {},
    createdAt: now,
    updatedAt: now,
  });

  return { kind: 'character', character };
}

function parseWorldbookAsset(
  raw: Record<string, unknown>,
  now: number,
  makeId: (prefix: string) => string,
  warnings: string[],
): StudioMaterializedAsset {
  const name = asTrimmedNonEmpty(raw.name, '');
  if (!name) throw new Error('世界书缺少有效的 name 名称字段');

  const worldbook = WorldbookSchema.parse({
    id: makeId('wb'),
    name,
    description: asString(raw.description),
    scope: asScope(raw.scope),
    boundTargetId: null,
    enabled: raw.enabled !== false,
    createdAt: now,
    updatedAt: now,
  });

  const rawEntries = Array.isArray(raw.entries) ? raw.entries : [];
  if (rawEntries.length === 0) {
    warnings.push('该世界书目前没有词条（entries 为空），可在对话中继续让 AI 补充设定词条。');
  }

  const entries: WorldbookEntry[] = rawEntries.map((item, idx) => {
    const rec = isRecord(item) ? item : {};
    const title = asTrimmedNonEmpty(rec.title, `词条 ${idx + 1}`);
    const depth = Math.max(0, Math.min(100, Math.round(asFiniteNumber(rec.depth, 4))));
    const order = Math.round(asFiniteNumber(rec.order, (idx + 1) * 10));
    const probability = Math.max(0, Math.min(100, asFiniteNumber(rec.probability, 100)));
    return WorldbookEntrySchema.parse({
      id: makeId('wbe'),
      worldbookId: worldbook.id,
      title,
      keys: asStringList(rec.keys),
      secondaryKeys: asStringList(rec.secondaryKeys),
      useRegex: rec.useRegex === true,
      caseSensitive: rec.caseSensitive === true,
      constant: rec.constant === true,
      selective: rec.selective === true,
      content: asString(rec.content),
      position: asPosition(rec.position),
      depth,
      order,
      probability,
      enabled: rec.enabled !== false,
      createdAt: now,
      updatedAt: now,
    });
  });

  return { kind: 'worldbook', worldbook, entries };
}

/** 解析并严格校验工坊 LLM 输出（或编辑器手改 JSON）为可直接落库的领域资产 */
export function parseStudioDraft(
  kind: StudioAssetKind,
  rawText: string,
  options: StudioIdOptions = {},
): StudioParseResult {
  const jsonText = extractJsonObject(rawText);
  if (!jsonText) {
    return {
      ok: false,
      error: '未在响应中找到合法的 JSON 对象，请尝试让模型重新按 JSON 格式输出。',
      rawText,
    };
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      error: `JSON 语法解析失败：${err instanceof Error ? err.message : String(err)}`,
      rawText,
    };
  }

  if (!isRecord(decoded)) {
    return { ok: false, error: '顶层 JSON 必须是一个对象。', rawText };
  }

  const reply = asTrimmedNonEmpty(decoded.reply, '已生成结构化草案，请在右侧实时预览并按需微调。');
  const assetPayload = isRecord(decoded.asset) ? decoded.asset : decoded;
  const now = options.now ?? Date.now();
  const makeId = options.idFactory ?? defaultStudioIdFactory;
  const warnings: string[] = [];

  try {
    let asset: StudioMaterializedAsset;
    switch (kind) {
      case 'character':
        asset = parseCharacterAsset(assetPayload, now, makeId, warnings);
        break;
      case 'worldbook':
        asset = parseWorldbookAsset(assetPayload, now, makeId, warnings);
        break;
      case 'rule_pack':
        asset = parseRulePackAsset(assetPayload, now, makeId, warnings);
        break;
      case 'ui_template':
        asset = parseUiTemplateAsset(assetPayload, now, makeId, warnings);
        break;
    }

    return {
      ok: true,
      reply,
      asset,
      warnings,
      rawJson: serializeStudioAssetForEditor(asset),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      rawText,
    };
  }
}

/** 将物化资产转为去掉内部时间戳与外键噪声的整洁 JSON，便于工坊二次微调与继续喂给模型 */
export function serializeStudioAssetForEditor(asset: StudioMaterializedAsset): string {
  switch (asset.kind) {
    case 'character': {
      const c = asset.character;
      return JSON.stringify(
        {
          name: c.name,
          description: c.description,
          personality: c.personality,
          scenario: c.scenario,
          firstMessage: c.firstMessage,
          alternateGreetings: c.alternateGreetings,
          exampleDialogue: c.exampleDialogue,
          systemPrompt: c.systemPrompt,
          postHistoryInstructions: c.postHistoryInstructions,
          creatorNotes: c.creatorNotes,
          tags: c.tags,
        },
        null,
        2,
      );
    }
    case 'worldbook': {
      const wb = asset.worldbook;
      return JSON.stringify(
        {
          name: wb.name,
          description: wb.description,
          scope: wb.scope,
          entries: asset.entries.map((e) => ({
            title: e.title,
            keys: e.keys,
            secondaryKeys: e.secondaryKeys,
            constant: e.constant,
            selective: e.selective,
            useRegex: e.useRegex,
            caseSensitive: e.caseSensitive,
            position: e.position,
            depth: e.depth,
            order: e.order,
            probability: e.probability,
            content: e.content,
          })),
        },
        null,
        2,
      );
    }
    case 'rule_pack': {
      const rp = asset.rulePack;
      return JSON.stringify(
        {
          name: rp.name,
          version: rp.version,
          description: rp.description,
          attributes: rp.attributes,
          races: rp.races,
          formulas: rp.formulas,
          cycles: rp.cycles,
          equipments: rp.equipments,
          conflictOrder: rp.conflictOrder,
        },
        null,
        2,
      );
    }
    case 'ui_template': {
      const tpl = asset.template;
      return JSON.stringify(
        {
          name: tpl.name,
          description: tpl.description,
          scope: tpl.scope,
          html: tpl.html,
          css: tpl.css,
          js: tpl.js,
          variableSchema: tpl.variableSchema,
          sampleValues: asset.previewPayload.values,
        },
        null,
        2,
      );
    }
  }
}
