export type ChanceComparator = 'lt' | 'lte' | 'gt' | 'gte' | 'eq';

/** 可扩展概率修正项（彻底取代旧版 extra~extra4 死参数） */
export interface ChanceModifier {
  id?: string;
  /** 来源分类，如 'equipment' | 'cycle' | 'status_influence' | 'world_rule' | 'keyword' */
  source: string;
  /** 人类可读说明，用于原因链与调试透视 */
  label: string;
  /** 百分比点数增量（可正可负，例如 +15 表示提升 15%，-20 表示降低 20%） */
  delta: number;
}

export interface ChanceEvaluateInput {
  /** 基础概率（百分比，保留原始值参与运算，仅在最后一步钳制至 [0, 100]） */
  baseChance: number;
  /** 任意数量的可扩展概率修正列表 */
  modifiers?: readonly ChanceModifier[];
  /**
   * 外部注入的确定性骰值（范围 [0, 100)，例如 0..99）。
   * 严格校验下界 >= 0 且 < 100，堵死旧版负骰值让 0% 命中的漏洞。
   */
  dice?: number;
  /** 可选自定义随机数生成器（返回 [0, 1)），当未提供 dice 时使用 */
  rng?: () => number;
}

export interface ChanceRollResult {
  baseChance: number;
  appliedModifiers: ChanceModifier[];
  ignoredModifiers: ChanceModifier[];
  /** 叠加全部修正后的未钳制总概率 */
  rawTotal: number;
  /** 最终钳制到 [0, 100] 的有效命中概率 */
  finalChance: number;
  /** 本次掷骰结果（[0, 100)） */
  dice: number;
  /** 是否命中（finalChance <= 0 恒否，>= 100 恒是，否则 dice < finalChance） */
  hit: boolean;
  /** 完整自洽的原因链，绝不省略 baseChance == 100 被扣减的场景 */
  reasons: string[];
  reasonSummary: string;
}

function cleanFloat(value: number): number {
  const rounded = Math.round(value * 1e9) / 1e9;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatSigned(delta: number): string {
  return delta > 0 ? `+${delta}%` : `${delta}%`;
}

function resolveDice(dice: number | undefined, rng: (() => number) | undefined): number {
  if (dice !== undefined) {
    if (!Number.isFinite(dice) || dice < 0 || dice >= 100) {
      throw new RangeError(`骰值 dice 必须落在 [0, 100) 区间内，收到: ${String(dice)}`);
    }
    return cleanFloat(dice);
  }
  const sample = (rng ?? Math.random)();
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) {
    throw new RangeError(`rng() 返回值必须落在 [0, 1) 区间内，收到: ${String(sample)}`);
  }
  return Math.floor(sample * 100);
}

/**
 * 确定性透明概率判定引擎：
 * - 不提前钳制 baseChance，确保 base=120 叠加 -30 后正确等于 90%，而非旧版被截断成 70%；
 * - 统一消费任意长度 ChanceModifier[]，彻底移除旧版 extra~extra4 死槽位；
 * - 强制校验 dice ∈ [0, 100)，消除负数骰值绕过 0% 概率的漏洞；
 * - 始终生成与算式严格一致的原因链（不跳过 baseChance == 100 情况）。
 */
export function evaluateChance(input: ChanceEvaluateInput): ChanceRollResult {
  if (!Number.isFinite(input.baseChance)) {
    throw new RangeError(`基础概率 baseChance 必须为有限数字，收到: ${String(input.baseChance)}`);
  }

  const baseChance = cleanFloat(input.baseChance);
  const appliedModifiers: ChanceModifier[] = [];
  const ignoredModifiers: ChanceModifier[] = [];
  const reasons: string[] = [`基础 ${baseChance}%`];

  let deltaSum = 0;
  for (const mod of input.modifiers ?? []) {
    if (!Number.isFinite(mod.delta) || mod.delta === 0) {
      ignoredModifiers.push(mod);
      continue;
    }
    const cleanDelta = cleanFloat(mod.delta);
    const normalizedMod: ChanceModifier = { ...mod, delta: cleanDelta };
    appliedModifiers.push(normalizedMod);
    deltaSum = cleanFloat(deltaSum + cleanDelta);
    reasons.push(`${normalizedMod.label}(${normalizedMod.source}) ${formatSigned(cleanDelta)}`);
  }

  const rawTotal = cleanFloat(baseChance + deltaSum);
  const finalChance = cleanFloat(Math.min(Math.max(rawTotal, 0), 100));
  if (finalChance !== rawTotal) {
    reasons.push(`钳制 ${rawTotal}% -> ${finalChance}%`);
  }

  const dice = resolveDice(input.dice, input.rng);
  const hit = finalChance <= 0 ? false : finalChance >= 100 ? true : dice < finalChance;
  reasons.push(`结果 ${finalChance}%（掷骰 ${dice} => ${hit ? '命中' : '未命中'}）`);

  return {
    baseChance,
    appliedModifiers,
    ignoredModifiers,
    rawTotal,
    finalChance,
    dice,
    hit,
    reasons,
    reasonSummary: reasons.join(' | '),
  };
}

/**
 * 构造线性属性偏离修正（使用四舍五入，修复旧版向零截断 `.toInt()` 带来的正负不对称偏差）。
 * 例如：体能锚点 60，当前值 40，权重 0.5 => (60 - 40) * 0.5 = +10%。
 */
export function createLinearAttrModifier(params: {
  id?: string;
  source?: string;
  label: string;
  attrValue: number;
  anchor: number;
  weight: number;
}): ChanceModifier | null {
  if (
    !Number.isFinite(params.attrValue) ||
    !Number.isFinite(params.anchor) ||
    !Number.isFinite(params.weight)
  ) {
    return null;
  }
  const delta = cleanFloat(Math.round((params.anchor - params.attrValue) * params.weight));
  if (delta === 0) return null;
  return {
    ...(params.id !== undefined ? { id: params.id } : {}),
    source: params.source ?? 'status_linear',
    label: params.label,
    delta,
  };
}

/** 通用数值比较函数（补齐 lte/gte/eq，拒绝非法 comparator 静默回退） */
export function compareNumber(
  actual: number,
  comparator: ChanceComparator,
  threshold: number,
): boolean {
  if (!Number.isFinite(actual) || !Number.isFinite(threshold)) {
    return false;
  }
  switch (comparator) {
    case 'lt':
      return actual < threshold;
    case 'lte':
      return actual <= threshold;
    case 'gt':
      return actual > threshold;
    case 'gte':
      return actual >= threshold;
    case 'eq':
      return actual === threshold;
  }
}

/** 构造阈值型状态影响概率修正（仅当满足严格比较条件时返回修正项） */
export function createThresholdInfluenceModifier(params: {
  id?: string;
  source?: string;
  label: string;
  attrValue: number;
  comparator: ChanceComparator;
  threshold: number;
  delta: number;
}): ChanceModifier | null {
  if (!Number.isFinite(params.delta) || params.delta === 0) return null;
  if (!compareNumber(params.attrValue, params.comparator, params.threshold)) {
    return null;
  }
  return {
    ...(params.id !== undefined ? { id: params.id } : {}),
    source: params.source ?? 'status_threshold',
    label: params.label,
    delta: cleanFloat(params.delta),
  };
}
