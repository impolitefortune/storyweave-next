import {
  RaceOverrideSchema,
  StatusAttrDefSchema,
  type RaceAttrOverride,
  type RaceOverride,
  type StatusAttrDef,
} from '../types/session.js';
import type { RuleStateScalar } from '../types/content.js';

export type SchemaIssueSeverity = 'error' | 'warning';

export interface SchemaValidationIssue {
  severity: SchemaIssueSeverity;
  path: string;
  code:
    | 'DUPLICATE_ATTR_KEY'
    | 'DUPLICATE_RACE_ID'
    | 'INVALID_ATTR_DEF'
    | 'INVALID_RACE_DEF'
    | 'UNKNOWN_OVERRIDE_ATTR'
    | 'REVERSED_EFFECTIVE_BOUNDS'
    | 'OVERRIDE_INITIAL_OUT_OF_RANGE'
    | 'INITIAL_AUTO_CLAMPED'
    | 'THRESHOLD_OUT_OF_RANGE';
  message: string;
}

export interface RaceResolutionResult {
  ok: boolean;
  attributes: StatusAttrDef[];
  issues: SchemaValidationIssue[];
}

/** 面向规则工坊 UI 编辑器的种族覆写对照行结构 */
export interface RaceOverrideEditorRow {
  key: string;
  label: string;
  unit: string;
  base: { min: number; max: number; initial: number };
  override: RaceAttrOverride;
  effective: { min: number; max: number; initial: number };
  overriddenFields: { min: boolean; max: boolean; initial: boolean };
  valid: boolean;
  error?: string;
}

export interface InitializedStatusState {
  schema: StatusAttrDef[];
  values: Record<string, number>;
  issues: SchemaValidationIssue[];
}

function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

/**
 * 确定性属性钳制：
 * 始终以属性明确定义的 [min, max] 为唯一边界真源（彻底修复旧版 allowNegative 与 min/max 互相冲突锁死 [0,0] 的缺陷）。
 */
export function clampAttrValue(
  value: number,
  attr: Pick<StatusAttrDef, 'min' | 'max' | 'initial'>,
): number {
  const lo = Math.min(attr.min, attr.max);
  const hi = Math.max(attr.min, attr.max);
  if (!Number.isFinite(value)) {
    const fallback = Number.isFinite(attr.initial) ? attr.initial : lo;
    return normalizeZero(Math.min(Math.max(fallback, lo), hi));
  }
  return normalizeZero(Math.min(Math.max(value, lo), hi));
}

/** 强类型校验属性定义集合（检查 Zod 规则、重复 key 与阈值合理性） */
export function validateStatusAttributes(
  attributes: readonly StatusAttrDef[],
): SchemaValidationIssue[] {
  const issues: SchemaValidationIssue[] = [];
  const seenKeys = new Set<string>();

  attributes.forEach((attr, index) => {
    const parsed = StatusAttrDefSchema.safeParse(attr);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        issues.push({
          severity: 'error',
          path: `attributes[${index}].${issue.path.join('.')}`,
          code: 'INVALID_ATTR_DEF',
          message: issue.message,
        });
      }
      return;
    }

    if (seenKeys.has(attr.key)) {
      issues.push({
        severity: 'error',
        path: `attributes[${index}].key`,
        code: 'DUPLICATE_ATTR_KEY',
        message: `属性键 "${attr.key}" 重复定义`,
      });
    } else {
      seenKeys.add(attr.key);
    }

    if (
      attr.thresholdValue !== undefined &&
      (attr.thresholdValue < attr.min || attr.thresholdValue > attr.max)
    ) {
      issues.push({
        severity: 'warning',
        path: `attributes[${index}].thresholdValue`,
        code: 'THRESHOLD_OUT_OF_RANGE',
        message: `属性 "${attr.key}" 的阈值 ${attr.thresholdValue} 超出 [${attr.min}, ${attr.max}] 区间`,
      });
    }
  });

  return issues;
}

/**
 * 将单个种族覆写安全合并到基础属性定义，返回全新不可变属性列表与完整诊断信息。
 * 保证任何调用方都可在落库或初始化前先 resolve，根治旧版 Preset 路径缓存跳过种族覆写的 Bug。
 */
export function resolveRaceAttributes(
  attributes: readonly StatusAttrDef[],
  race: RaceOverride | null | undefined,
): RaceResolutionResult {
  const issues: SchemaValidationIssue[] = validateStatusAttributes(attributes);
  if (!race) {
    return {
      ok: !issues.some((i) => i.severity === 'error'),
      attributes: attributes.map((a) => ({ ...a })),
      issues,
    };
  }

  const parsedRace = RaceOverrideSchema.safeParse(race);
  if (!parsedRace.success) {
    for (const issue of parsedRace.error.issues) {
      issues.push({
        severity: 'error',
        path: `race.${issue.path.join('.')}`,
        code: 'INVALID_RACE_DEF',
        message: issue.message,
      });
    }
    return {
      ok: false,
      attributes: attributes.map((a) => ({ ...a })),
      issues,
    };
  }

  const knownKeys = new Set(attributes.map((a) => a.key));
  for (const overrideKey of Object.keys(race.attrOverrides)) {
    if (!knownKeys.has(overrideKey)) {
      issues.push({
        severity: 'error',
        path: `race.${race.raceId}.attrOverrides.${overrideKey}`,
        code: 'UNKNOWN_OVERRIDE_ATTR',
        message: `种族 "${race.name}" 覆写了不存在的属性键 "${overrideKey}"`,
      });
    }
  }

  const resolved: StatusAttrDef[] = attributes.map((attr) => {
    const ov = race.attrOverrides[attr.key];
    if (!ov) {
      return { ...attr };
    }

    const nextMin = ov.min ?? attr.min;
    const nextMax = ov.max ?? attr.max;
    if (nextMin > nextMax) {
      issues.push({
        severity: 'error',
        path: `race.${race.raceId}.attrOverrides.${attr.key}`,
        code: 'REVERSED_EFFECTIVE_BOUNDS',
        message: `种族 "${race.name}" 对属性 "${attr.key}" 覆写后出现倒置边界 [${nextMin}, ${nextMax}]`,
      });
      return { ...attr };
    }

    let nextInitial: number;
    if (ov.initial !== undefined) {
      if (ov.initial < nextMin || ov.initial > nextMax) {
        issues.push({
          severity: 'error',
          path: `race.${race.raceId}.attrOverrides.${attr.key}.initial`,
          code: 'OVERRIDE_INITIAL_OUT_OF_RANGE',
          message: `种族 "${race.name}" 对属性 "${attr.key}" 的初始值 ${ov.initial} 超出覆写后区间 [${nextMin}, ${nextMax}]`,
        });
        nextInitial = clampAttrValue(ov.initial, {
          min: nextMin,
          max: nextMax,
          initial: attr.initial,
        });
      } else {
        nextInitial = normalizeZero(ov.initial);
      }
    } else {
      const clamped = clampAttrValue(attr.initial, {
        min: nextMin,
        max: nextMax,
        initial: attr.initial,
      });
      if (clamped !== attr.initial) {
        issues.push({
          severity: 'warning',
          path: `race.${race.raceId}.attrOverrides.${attr.key}.initial`,
          code: 'INITIAL_AUTO_CLAMPED',
          message: `属性 "${attr.key}" 原初始值 ${attr.initial} 超出种族区间 [${nextMin}, ${nextMax}]，已自动钳制为 ${clamped}`,
        });
      }
      nextInitial = clamped;
    }

    return {
      ...attr,
      min: normalizeZero(nextMin),
      max: normalizeZero(nextMax),
      initial: nextInitial,
    };
  });

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    attributes: resolved,
    issues,
  };
}

/** 校验整组种族覆写配置（检查重复 raceId 与每套种族对基础属性的合并合法性） */
export function validateRaceOverrides(
  attributes: readonly StatusAttrDef[],
  races: readonly RaceOverride[],
): SchemaValidationIssue[] {
  const issues: SchemaValidationIssue[] = validateStatusAttributes(attributes);
  const seenRaceIds = new Set<string>();

  races.forEach((race, index) => {
    if (seenRaceIds.has(race.raceId)) {
      issues.push({
        severity: 'error',
        path: `races[${index}].raceId`,
        code: 'DUPLICATE_RACE_ID',
        message: `种族 ID "${race.raceId}" 重复定义`,
      });
    } else {
      seenRaceIds.add(race.raceId);
    }

    const res = resolveRaceAttributes(attributes, race);
    for (const issue of res.issues) {
      if (issue.path.startsWith('race.')) {
        issues.push(issue);
      }
    }
  });

  return issues;
}

/** 生成面向规则包编辑器 UI 的种族覆写对比矩阵 */
export function buildRaceOverrideMatrix(
  attributes: readonly StatusAttrDef[],
  race: RaceOverride | null | undefined,
): RaceOverrideEditorRow[] {
  return attributes.map((attr) => {
    const ov: RaceAttrOverride = race?.attrOverrides[attr.key] ?? {};
    const nextMin = ov.min ?? attr.min;
    const nextMax = ov.max ?? attr.max;
    let valid = true;
    let error: string | undefined;

    if (nextMin > nextMax) {
      valid = false;
      error = `覆写后下界 ${nextMin} 大于上界 ${nextMax}`;
    } else if (ov.initial !== undefined && (ov.initial < nextMin || ov.initial > nextMax)) {
      valid = false;
      error = `覆写初始值 ${ov.initial} 超出有效区间 [${nextMin}, ${nextMax}]`;
    }

    const effectiveMin = valid ? normalizeZero(nextMin) : attr.min;
    const effectiveMax = valid ? normalizeZero(nextMax) : attr.max;
    const rawInitial = ov.initial ?? attr.initial;
    const effectiveInitial = clampAttrValue(rawInitial, {
      min: effectiveMin,
      max: effectiveMax,
      initial: attr.initial,
    });

    return {
      key: attr.key,
      label: attr.label,
      unit: attr.unit,
      base: { min: attr.min, max: attr.max, initial: attr.initial },
      override: { ...ov },
      effective: { min: effectiveMin, max: effectiveMax, initial: effectiveInitial },
      overriddenFields: {
        min: ov.min !== undefined,
        max: ov.max !== undefined,
        initial: ov.initial !== undefined,
      },
      valid,
      ...(error !== undefined ? { error } : {}),
    };
  });
}

/**
 * 一步初始化角色有效属性 Schema 与初始数值快照：
 * 先执行种族覆写，再叠加角色初始数值覆盖并按覆写后区间严格钳制。
 */
export function initializeCharacterStatus(
  attributes: readonly StatusAttrDef[],
  options: {
    race?: RaceOverride | null;
    characterInitialState?: Readonly<Record<string, RuleStateScalar>>;
  } = {},
): InitializedStatusState {
  const resolved = resolveRaceAttributes(attributes, options.race);
  const values: Record<string, number> = {};

  for (const attr of resolved.attributes) {
    const custom = options.characterInitialState?.[attr.key];
    const candidate = typeof custom === 'number' && Number.isFinite(custom) ? custom : attr.initial;
    values[attr.key] = clampAttrValue(candidate, attr);
  }

  return {
    schema: resolved.attributes,
    values,
    issues: resolved.issues,
  };
}
