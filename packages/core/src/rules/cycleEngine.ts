import { CycleDefSchema, type CycleDef } from '../types/session.js';

export interface NormalizedCycleDurations {
  durations: number[];
  totalPeriod: number;
  repaired: boolean;
  warnings: string[];
}

export interface CycleSnapshot {
  cycleId: string;
  cycleName: string;
  unit: string;
  /** 1-based 回合计数 */
  turn: number;
  offset: number;
  /** 0-based 当前所处阶段索引 */
  phaseIndex: number;
  phaseName: string;
  phaseDuration: number;
  /** 在当前阶段已过去的回合数（0 .. phaseDuration - 1） */
  elapsedInPhase: number;
  /** 含当前回合在内，距切换至下一阶段还剩的回合数（1 .. phaseDuration） */
  remainingInPhase: number;
  totalPeriod: number;
  /** 当前属于第几轮完整周期（1-based，允许负回合向后推演） */
  cycleNumber: number;
  warnings: string[];
}

export interface CycleAdvanceResult {
  previous: CycleSnapshot;
  current: CycleSnapshot;
  phaseChanged: boolean;
  wrappedCycle: boolean;
  /** 推进期间进入的新阶段索引序列（用于多回合跳跃时顺序触发过渡钩子） */
  enteredPhases: number[];
}

function positiveMod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/**
 * 纵深防御式归一化周期 durations：
 * 根治旧版空 durations 退化为 [1] 导致所有未填阶段时长周期永久卡死在第 0 期的 P0 死锁 Bug。
 * 无论外部输入为空、短于 phases、长于 phases 还是含 <=0 非法项，均按 phases.length 安全补齐并给出告警。
 */
export function normalizeCycleDurations(
  phases: readonly string[],
  durations: readonly number[] | undefined,
): NormalizedCycleDurations {
  if (phases.length === 0) {
    throw new Error('周期定义至少需要包含 1 个阶段（phases 不能为空）');
  }

  const raw = durations ?? [];
  const warnings: string[] = [];
  let repaired = false;

  if (raw.length === 0) {
    repaired = true;
    warnings.push(`周期 durations 为空，已按阶段数 ${phases.length} 逐位补齐为每期 1 回合`);
  } else if (raw.length < phases.length) {
    repaired = true;
    warnings.push(
      `周期 durations 长度 (${raw.length}) 短于阶段数 (${phases.length})，缺失段已补齐为 1`,
    );
  } else if (raw.length > phases.length) {
    repaired = true;
    warnings.push(
      `周期 durations 长度 (${raw.length}) 超出阶段数 (${phases.length})，多余项已截断`,
    );
  }

  const normalized: number[] = [];
  for (let i = 0; i < phases.length; i += 1) {
    const candidate = raw[i];
    if (typeof candidate !== 'number' || !Number.isFinite(candidate) || candidate < 1) {
      if (candidate !== undefined) {
        repaired = true;
        warnings.push(`第 ${i} 阶段持续时长 (${String(candidate)}) 非正整数，已修正为 1`);
      }
      normalized.push(1);
    } else {
      const intVal = Math.floor(candidate);
      if (intVal !== candidate) {
        repaired = true;
        warnings.push(`第 ${i} 阶段持续时长 (${candidate}) 非整数，已向下取整为 ${intVal}`);
      }
      normalized.push(intVal);
    }
  }

  const totalPeriod = normalized.reduce((acc, d) => acc + d, 0);
  return { durations: normalized, totalPeriod, repaired, warnings };
}

/** 校验周期定义是否严格满足 Schema */
export function validateCycleDef(
  cycle: unknown,
): { ok: true; data: CycleDef } | { ok: false; errors: string[] } {
  const parsed = CycleDefSchema.safeParse(cycle);
  if (parsed.success) {
    return { ok: true, data: parsed.data };
  }
  return {
    ok: false,
    errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'cycle'}: ${i.message}`),
  };
}

/**
 * 确定性计算指定回合（1-based）下周期的当前阶段与剩余回合数。
 * 对非正数回合及大偏移量均采用数学正模安全循环，保证阶段索引恒在 [0, phases.length - 1]。
 */
export function evaluateCycle(
  cycle: Pick<CycleDef, 'id' | 'name' | 'phases' | 'durations' | 'unit'> & { offset?: number },
  turn: number,
  offsetOverride?: number,
): CycleSnapshot {
  if (!Number.isFinite(turn)) {
    throw new Error(`周期计算回合数必须为有限数字，收到: ${String(turn)}`);
  }

  const normalized = normalizeCycleDurations(cycle.phases, cycle.durations);
  const offset = Number.isFinite(offsetOverride)
    ? Math.trunc(offsetOverride!)
    : Math.trunc(cycle.offset ?? 0);
  const intTurn = Math.trunc(turn);
  const shifted = intTurn - 1 - offset;
  const posInCycle = positiveMod(shifted, normalized.totalPeriod);
  const cycleNumber = Math.floor(shifted / normalized.totalPeriod) + 1;

  let cursor = posInCycle;
  let phaseIndex = 0;
  for (let i = 0; i < normalized.durations.length; i += 1) {
    const dur = normalized.durations[i]!;
    if (cursor < dur) {
      phaseIndex = i;
      break;
    }
    cursor -= dur;
  }

  const phaseDuration = normalized.durations[phaseIndex]!;
  return {
    cycleId: cycle.id,
    cycleName: cycle.name,
    unit: cycle.unit,
    turn: intTurn,
    offset,
    phaseIndex,
    phaseName: cycle.phases[phaseIndex]!,
    phaseDuration,
    elapsedInPhase: cursor,
    remainingInPhase: phaseDuration - cursor,
    totalPeriod: normalized.totalPeriod,
    cycleNumber,
    warnings: normalized.warnings,
  };
}

/** 推进指定回合数并返回前后周期快照及跨越的新阶段列表 */
export function advanceCycle(
  cycle: Pick<CycleDef, 'id' | 'name' | 'phases' | 'durations' | 'unit'> & { offset?: number },
  currentTurn: number,
  deltaTurns = 1,
  offsetOverride?: number,
): CycleAdvanceResult {
  const safeDelta = Number.isFinite(deltaTurns) ? Math.trunc(deltaTurns) : 0;
  const previous = evaluateCycle(cycle, currentTurn, offsetOverride);
  const current = evaluateCycle(cycle, currentTurn + safeDelta, offsetOverride);

  const enteredPhases: number[] = [];
  if (safeDelta > 0) {
    let lastPhase = previous.phaseIndex;
    const steps = Math.min(safeDelta, previous.totalPeriod * 2);
    for (let step = 1; step <= steps; step += 1) {
      const snap = evaluateCycle(cycle, currentTurn + step, offsetOverride);
      if (snap.phaseIndex !== lastPhase) {
        enteredPhases.push(snap.phaseIndex);
        lastPhase = snap.phaseIndex;
      }
    }
  }

  return {
    previous,
    current,
    phaseChanged: previous.phaseIndex !== current.phaseIndex || enteredPhases.length > 0,
    wrappedCycle: current.cycleNumber > previous.cycleNumber,
    enteredPhases,
  };
}
