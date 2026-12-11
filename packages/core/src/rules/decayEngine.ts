import type { DecayGranularity, StatusAttrDef } from '../types/session.js';
import { clampAttrValue } from './statusSchema.js';

export interface DecayTickOptions {
  /** 本次推进的衰减粒度（默认 'per_turn'） */
  granularity?: DecayGranularity;
  /** 衰减倍率因子（如跨小时推进时可传小时数，默认 1） */
  factor?: number;
  /** 是否开启衰减结算（默认 true） */
  enabled?: boolean;
}

export interface DecayChange {
  key: string;
  label: string;
  previous: number;
  next: number;
  delta: number;
  clamped: boolean;
  thresholdCrossed: boolean;
  thresholdLabel?: string;
}

export interface DecayTickResult {
  nextValues: Record<string, number>;
  changes: DecayChange[];
}

export interface EntityDecayInput {
  entityId: string;
  attributes: readonly StatusAttrDef[];
  values: Readonly<Record<string, number>>;
}

export interface EntityDecayResult extends DecayTickResult {
  entityId: string;
}

/** 消除十进制减法引入的极小二进制浮点毛刺（如 99.69999999999999 -> 99.7） */
function cleanFloat(value: number): number {
  const rounded = Math.round(value * 1e9) / 1e9;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * 纯函数数值衰减结算引擎：
 * - decayPerTurn > 0 表示衰减（下降），< 0 表示自然恢复（上升）
 * - 严格按属性 [min, max] 钳制，永不越界
 * - 仅在单向向下穿越 thresholdValue（previous > threshold && next <= threshold）时触发低阈值告警
 */
export function tickDecay(
  attributes: readonly StatusAttrDef[],
  values: Readonly<Record<string, number>>,
  options: DecayTickOptions = {},
): DecayTickResult {
  const granularity: DecayGranularity = options.granularity ?? 'per_turn';
  const factor = options.factor ?? 1;
  const enabled = options.enabled ?? true;
  const nextValues: Record<string, number> = { ...values };

  if (!enabled || !Number.isFinite(factor) || factor <= 0) {
    return { nextValues, changes: [] };
  }

  const changes: DecayChange[] = [];

  for (const attr of attributes) {
    const attrGranularity = attr.decayGranularity ?? 'per_turn';
    if (attr.decayPerTurn === 0 || attrGranularity !== granularity) {
      continue;
    }

    const rawPrev = values[attr.key];
    const previous =
      typeof rawPrev === 'number' && Number.isFinite(rawPrev) ? rawPrev : attr.initial;

    const rawNext = cleanFloat(previous - attr.decayPerTurn * factor);
    const next = clampAttrValue(rawNext, attr);
    nextValues[attr.key] = next;

    const delta = cleanFloat(next - previous);
    if (delta === 0) {
      continue;
    }

    const thresholdCrossed =
      attr.thresholdValue !== undefined &&
      previous > attr.thresholdValue &&
      next <= attr.thresholdValue;

    changes.push({
      key: attr.key,
      label: attr.label,
      previous,
      next,
      delta,
      clamped: next !== rawNext,
      thresholdCrossed,
      ...(thresholdCrossed && attr.thresholdLabel ? { thresholdLabel: attr.thresholdLabel } : {}),
    });
  }

  return { nextValues, changes };
}

/**
 * 批量对所有参与角色（含玩家与在场 NPC）按统一口径执行衰减，
 * 根治旧版 PER_TURN/PER_SCENE 漏玩家、PER_WORLD_TIME 漏移动耗时的分裂缺陷。
 */
export function tickDecayForEntities(
  entities: readonly EntityDecayInput[],
  options: DecayTickOptions = {},
): EntityDecayResult[] {
  return entities.map((entity) => ({
    entityId: entity.entityId,
    ...tickDecay(entity.attributes, entity.values, options),
  }));
}
