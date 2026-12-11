import type { SandboxStatusPayload } from '../engine/statusExtraction.js';
import { evaluateFormulaList } from '../rules/formulaEngine.js';
import {
  RulePackSchema,
  UiTemplateSchema,
  type BindingScope,
  type ConflictSource,
  type CycleDef,
  type EquipmentDef,
  type FormulaDef,
  type RaceOverride,
  type RulePack,
  type StatusAttrDef,
} from '../types/index.js';
import type { StudioMaterializedAsset } from './studioTypes.js';

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

export function asTrimmedNonEmpty(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : fallback;
}

export function asFiniteNumber(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : fallback;
}

export function asStringList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
}

export function asScope(v: unknown): BindingScope {
  return v === 'character' || v === 'session' ? v : 'global';
}

export function slugifyId(raw: string, fallbackPrefix: string, index: number): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 64) : `${fallbackPrefix}_${index + 1}`;
}

export function parseRulePackAsset(
  raw: Record<string, unknown>,
  now: number,
  makeId: (prefix: string) => string,
  warnings: string[],
): StudioMaterializedAsset {
  const name = asTrimmedNonEmpty(raw.name, '');
  if (!name) throw new Error('规则包缺少有效的 name 名称字段');

  const rawAttrs = Array.isArray(raw.attributes) ? raw.attributes : [];
  const attributes: StatusAttrDef[] = rawAttrs.map((item, idx) => {
    const rec = isRecord(item) ? item : {};
    const key = slugifyId(asString(rec.key), 'attr', idx);
    const label = asTrimmedNonEmpty(rec.label, key);
    let min = asFiniteNumber(rec.min, 0);
    let max = asFiniteNumber(rec.max, 100);
    if (min > max) {
      warnings.push(`属性「${label}」的 min(${min}) > max(${max})，已自动对调修正。`);
      [min, max] = [max, min];
    }
    let initial = asFiniteNumber(rec.initial, max);
    if (initial < min || initial > max) {
      const clamped = Math.min(max, Math.max(min, initial));
      warnings.push(
        `属性「${label}」初始值 ${initial} 超出 [${min}, ${max}]，已钳制为 ${clamped}。`,
      );
      initial = clamped;
    }
    const granularity =
      rec.decayGranularity === 'per_scene' || rec.decayGranularity === 'per_world_time'
        ? rec.decayGranularity
        : 'per_turn';
    const thresholdValue =
      rec.thresholdValue !== undefined && rec.thresholdValue !== null
        ? asFiniteNumber(rec.thresholdValue, Number.NaN)
        : Number.NaN;
    return {
      key,
      label,
      min,
      max,
      initial,
      decayPerTurn: asFiniteNumber(rec.decayPerTurn, 0),
      decayGranularity: granularity,
      ...(Number.isFinite(thresholdValue) ? { thresholdValue } : {}),
      ...(typeof rec.thresholdLabel === 'string' && rec.thresholdLabel.trim()
        ? { thresholdLabel: rec.thresholdLabel.trim().slice(0, 120) }
        : {}),
      unit: asString(rec.unit).slice(0, 32),
    };
  });

  const rawRaces = Array.isArray(raw.races) ? raw.races : [];
  const races: RaceOverride[] = rawRaces.map((item, idx) => {
    const rec = isRecord(item) ? item : {};
    const raceName = asTrimmedNonEmpty(rec.name, `种族 ${idx + 1}`);
    const raceId = slugifyId(asString(rec.raceId) || raceName, 'race', idx);
    const attrOverrides: RaceOverride['attrOverrides'] = {};
    if (isRecord(rec.attrOverrides)) {
      for (const [attrKey, ov] of Object.entries(rec.attrOverrides)) {
        if (!isRecord(ov)) continue;
        const entry: { min?: number; max?: number; initial?: number } = {};
        if (ov.min !== undefined) entry.min = asFiniteNumber(ov.min, 0);
        if (ov.max !== undefined) entry.max = asFiniteNumber(ov.max, 100);
        if (entry.min !== undefined && entry.max !== undefined && entry.min > entry.max) {
          [entry.min, entry.max] = [entry.max, entry.min];
          warnings.push(`种族「${raceName}」覆写 ${attrKey} 的上下界反转，已自动对调。`);
        }
        if (ov.initial !== undefined) entry.initial = asFiniteNumber(ov.initial, 0);
        attrOverrides[attrKey] = entry;
      }
    }
    return { raceId, name: raceName, attrOverrides };
  });

  const rawFormulas = Array.isArray(raw.formulas) ? raw.formulas : [];
  const formulas: FormulaDef[] = [];
  for (let idx = 0; idx < rawFormulas.length; idx += 1) {
    const item = rawFormulas[idx];
    if (!isRecord(item)) continue;
    const expression = asString(item.expression).trim();
    if (!expression) continue;
    const key = slugifyId(asString(item.key), 'formula', idx);
    const targetKey = asString(item.targetKey).trim();
    formulas.push({
      key,
      expression,
      ...(targetKey ? { targetKey } : {}),
      description: asString(item.description),
    });
  }

  const rawCycles = Array.isArray(raw.cycles) ? raw.cycles : [];
  const cycles: CycleDef[] = [];
  for (let idx = 0; idx < rawCycles.length; idx += 1) {
    const item = rawCycles[idx];
    if (!isRecord(item)) continue;
    const phases = asStringList(item.phases);
    if (phases.length === 0) continue;
    const rawDurations = Array.isArray(item.durations) ? item.durations : [];
    const durations = phases.map((_, pIdx) => {
      const val = Math.round(asFiniteNumber(rawDurations[pIdx], 1));
      return val > 0 ? val : 1;
    });
    const cName = asTrimmedNonEmpty(item.name, `周期 ${idx + 1}`);
    if (rawDurations.length !== phases.length) {
      warnings.push(`周期「${cName}」的 durations 与 phases 长度不一致，已按正整数补齐。`);
    }
    cycles.push({
      id: slugifyId(asString(item.id) || cName, 'cycle', idx),
      name: cName,
      phases,
      durations,
      offset: Math.round(asFiniteNumber(item.offset, 0)),
      unit: asTrimmedNonEmpty(item.unit, 'turn'),
    });
  }

  const rawEquips = Array.isArray(raw.equipments) ? raw.equipments : [];
  const equipments: EquipmentDef[] = rawEquips.map((item, idx) => {
    const rec = isRecord(item) ? item : {};
    const eName = asTrimmedNonEmpty(rec.name, `装备 ${idx + 1}`);
    const parseMods = (arr: unknown) =>
      Array.isArray(arr)
        ? arr.filter(isRecord).map((m) => ({
            attrKey: asTrimmedNonEmpty(m.attrKey, attributes[0]?.key ?? 'hp'),
            value: asFiniteNumber(m.value, 0),
            unit: m.unit === 'PERCENT' ? ('PERCENT' as const) : ('FLAT' as const),
          }))
        : [];
    const variants: Record<string, EquipmentDef['modifiers']> = {};
    if (isRecord(rec.variants)) {
      for (const [vk, vv] of Object.entries(rec.variants)) {
        if (Array.isArray(vv)) variants[vk] = parseMods(vv);
      }
    }
    return {
      id: slugifyId(asString(rec.id) || eName, 'equip', idx),
      name: eName,
      slot: asTrimmedNonEmpty(rec.slot, 'accessory').slice(0, 64),
      modifiers: parseMods(rec.modifiers),
      variants,
    };
  });

  const validConflicts: ConflictSource[] = Array.isArray(raw.conflictOrder)
    ? raw.conflictOrder.filter(
        (c): c is ConflictSource => c === 'manual' || c === 'hard_rule' || c === 'ai_proposal',
      )
    : [];

  const rulePack: RulePack = RulePackSchema.parse({
    id: makeId('rp'),
    name,
    version: asTrimmedNonEmpty(raw.version, '1.0.0').slice(0, 40),
    description: asString(raw.description),
    attributes,
    races,
    formulas,
    cycles,
    equipments,
    conflictOrder:
      validConflicts.length > 0 ? validConflicts : ['manual', 'hard_rule', 'ai_proposal'],
    createdAt: now,
    updatedAt: now,
  });

  // 使用确定性公式引擎做干跑试算，提前暴露非法函数或语法错误
  if (rulePack.formulas.length > 0) {
    const initVars: Record<string, number> = {};
    for (const attr of rulePack.attributes) initVars[attr.key] = attr.initial;
    const batch = evaluateFormulaList(rulePack.formulas, initVars);
    for (const trace of batch.traces) {
      if (!trace.ok) {
        warnings.push(
          `公式「${trace.key}」(${trace.expression}) 试算失败：${trace.error ?? '语法错误'}`,
        );
      } else if (trace.warnings.length > 0) {
        warnings.push(`公式「${trace.key}」告警：${trace.warnings.join('；')}`);
      }
    }
  }

  return { kind: 'rule_pack', rulePack };
}

function buildTemplatePreviewPayload(
  variableSchema: Record<string, unknown>,
  sampleValuesRaw: unknown,
  now: number,
): SandboxStatusPayload {
  const values: Record<string, unknown> = {};
  const attributeDefs: Array<{
    key: string;
    label: string;
    min: number;
    max: number;
    unit: string;
  }> = [];

  if (isRecord(sampleValuesRaw)) {
    for (const [k, v] of Object.entries(sampleValuesRaw)) values[k] = v;
  }

  for (const [key, meta] of Object.entries(variableSchema)) {
    if (!isRecord(meta)) continue;
    const label = asTrimmedNonEmpty(meta.label, key);
    const min = asFiniteNumber(meta.min, 0);
    const max = asFiniteNumber(meta.max, 100);
    const unit = asString(meta.unit);
    if (meta.min !== undefined || meta.max !== undefined) {
      attributeDefs.push({ key, label, min, max, unit });
      if (values[key] === undefined) values[key] = Math.round(min + (max - min) * 0.75);
    } else if (values[key] === undefined) {
      values[key] =
        typeof meta.default === 'string' || typeof meta.default === 'number'
          ? meta.default
          : '正常';
    }
  }

  if (Object.keys(values).length === 0) {
    values.hp = 80;
    values.mood = '平稳';
    attributeDefs.push({ key: 'hp', label: '状态', min: 0, max: 100, unit: '' });
  }

  return {
    mode: attributeDefs.length > 0 ? 'narrative' : 'quick',
    source: attributeDefs.length > 0 ? 'rule_engine' : 'quick_extract',
    turn: 1,
    values,
    meta: {
      attributeDefs: attributeDefs.length > 0 ? attributeDefs : undefined,
      cycles: [
        { cycleId: 'preview', name: '场景时序', phaseName: '预览阶段', remainingInPhase: 2 },
      ],
      updatedAt: now,
    },
  };
}

export function parseUiTemplateAsset(
  raw: Record<string, unknown>,
  now: number,
  makeId: (prefix: string) => string,
  warnings: string[],
): StudioMaterializedAsset {
  const name = asTrimmedNonEmpty(raw.name, '');
  if (!name) throw new Error('状态栏模板缺少有效的 name 名称字段');

  const html = asString(raw.html);
  const css = asString(raw.css);
  const js = asString(raw.js);
  if (!html.trim()) throw new Error('状态栏模板缺少 html 内容');

  if (/https?:\/\//i.test(`${html}\n${css}\n${js}`)) {
    warnings.push('检测到外链 URL（http/https），状态栏沙箱 CSP 会自动拦截所有外部网络资源。');
  }
  if (!js.includes('onStoryWeaveState') && !js.includes('storyweave:state')) {
    warnings.push(
      '模板脚本未监听 onStoryWeaveState / storyweave:state，实时数值可能无法自动刷新。',
    );
  }

  const variableSchema = isRecord(raw.variableSchema) ? raw.variableSchema : {};
  const template = UiTemplateSchema.parse({
    id: makeId('tpl'),
    name,
    description: asString(raw.description),
    scope: asScope(raw.scope),
    boundTargetId: null,
    html,
    css,
    js,
    variableSchema,
    enabled: raw.enabled !== false,
    createdAt: now,
    updatedAt: now,
  });

  const previewPayload = buildTemplatePreviewPayload(variableSchema, raw.sampleValues, now);
  return { kind: 'ui_template', template, previewPayload };
}
