import type { DecayGranularity, RulePack, StatusAttrDef } from '../types/session.js';
import type { RuleStateScalar } from '../types/content.js';
import { evaluateCycle, type CycleSnapshot } from './cycleEngine.js';
import { tickDecay, type DecayChange } from './decayEngine.js';
import {
  computeEquipmentStats,
  type EquipmentStackMode,
  type EquipmentStatBreakdown,
  type EquippedItemInput,
} from './equipmentEngine.js';
import {
  evaluateFormulaList,
  type FormulaEvalOptions,
  type FormulaTrace,
} from './formulaEngine.js';
import {
  resolveStateConflicts,
  type ConflictResolutionResult,
  type ExistingStateRecord,
  type StateChangeProposal,
} from './conflictArbiter.js';
import {
  clampAttrValue,
  resolveRaceAttributes,
  type SchemaValidationIssue,
} from './statusSchema.js';

export interface RuleTurnInput {
  /** 当前 1-based 回合号 */
  turn: number;
  /** 角色种族 ID（可选，自动从 RulePack.races 匹配） */
  raceId?: string | null;
  /** 本回合开始时的基础属性值表 */
  currentValues: Readonly<Record<string, number>>;
  /** 已落盘的既有状态来源记录（用于防止 AI 越权覆盖人工/硬规则设定） */
  existingStates?: Readonly<Record<string, ExistingStateRecord>>;
  /** 当前角色穿戴装备实例列表 */
  equippedItems?: readonly EquippedItemInput[];
  /** 本回合收集到的状态变更提案（人工 / 硬规则 / AI 提案） */
  proposals?: readonly StateChangeProposal[];
  /** 衰减选项（默认开启 per_turn, factor=1） */
  decay?: { enabled?: boolean; granularity?: DecayGranularity; factor?: number };
  /** 装备叠算模式（默认 base_percent_then_flat） */
  equipmentStackMode?: EquipmentStackMode;
  /** 公式求值选项 */
  formulaOptions?: FormulaEvalOptions;
  /** 额外禁止 AI 直接改写的确定性字段键 */
  extraLockedKeys?: readonly string[];
}

export interface RuleTurnEvaluation {
  turn: number;
  resolvedAttributes: StatusAttrDef[];
  /** 本回合落盘后的最新基础数值真源（衰减 + 冲突裁决后，严格钳制在 [min, max]） */
  baseValues: Record<string, number>;
  /** 只读派生有效值（在 baseValues 基础上叠加装备与公式，不污染落盘基础值） */
  effectiveValues: Record<string, number>;
  decayChanges: DecayChange[];
  cycles: CycleSnapshot[];
  conflictResolution: ConflictResolutionResult;
  equipmentBreakdown: Record<string, EquipmentStatBreakdown>;
  formulaTraces: FormulaTrace[];
  issues: SchemaValidationIssue[];
}

/**
 * 基于 RulePack 的纯函数单回合确定性规则组合求值器（零 UI、零网络、零副作用）：
 * 顺序：种族属性覆写 -> 确定性数值衰减 -> 周期阶段推进 -> 来源优先级冲突裁决 -> 装备有效值叠算 -> 派生公式求值。
 */
export function evaluateRuleTurn(pack: RulePack, input: RuleTurnInput): RuleTurnEvaluation {
  const race = input.raceId ? (pack.races.find((r) => r.raceId === input.raceId) ?? null) : null;
  const raceRes = resolveRaceAttributes(pack.attributes, race);
  const resolvedAttributes = raceRes.attributes;

  // 1. 补齐并钳制回合初始基础值
  const initialBase: Record<string, number> = {};
  for (const attr of resolvedAttributes) {
    const prev = input.currentValues[attr.key];
    initialBase[attr.key] = clampAttrValue(
      typeof prev === 'number' && Number.isFinite(prev) ? prev : attr.initial,
      attr,
    );
  }

  // 2. 执行确定性衰减
  const decayRes = tickDecay(resolvedAttributes, initialBase, input.decay);
  const baseValues: Record<string, number> = { ...decayRes.nextValues };

  // 3. 计算全部周期阶段快照
  const cycles = pack.cycles.map((cycle) => evaluateCycle(cycle, input.turn));

  // 4. 确定性冲突裁决（自动锁定有衰减规则的确定性字段，禁止 AI 偷改）
  const lockedKeys = new Set<string>(input.extraLockedKeys ?? []);
  for (const attr of resolvedAttributes) {
    if (attr.decayPerTurn !== 0) {
      lockedKeys.add(attr.key);
    }
  }

  const conflictResolution = resolveStateConflicts(input.proposals ?? [], {
    conflictOrder: pack.conflictOrder,
    existingStates: input.existingStates,
    lockedKeys,
    attributes: resolvedAttributes,
  });

  for (const [key, accepted] of Object.entries(conflictResolution.accepted)) {
    if (typeof accepted.value === 'number') {
      baseValues[key] = accepted.value;
    }
  }

  // 5. 装备有效值叠算（不回写 baseValues，严格遵守只读派生原则）
  const eqRes = computeEquipmentStats(baseValues, input.equippedItems ?? [], {
    attributes: resolvedAttributes,
    stackMode: input.equipmentStackMode ?? 'base_percent_then_flat',
    clampToSchema: true,
  });

  // 6. 派生公式求值（基于装备有效值计算，并向后兼容标量快照）
  const formulaRes = evaluateFormulaList(pack.formulas, eqRes.values, input.formulaOptions);

  // 对公式目标恰好是已定义属性的派生结果也按 Schema 钳制
  const attrMap = new Map(resolvedAttributes.map((a) => [a.key, a]));
  const effectiveValues: Record<string, number> = {};
  for (const [key, val] of Object.entries(formulaRes.values)) {
    const def = attrMap.get(key);
    effectiveValues[key] = def ? clampAttrValue(val, def) : val;
  }

  return {
    turn: input.turn,
    resolvedAttributes,
    baseValues,
    effectiveValues,
    decayChanges: decayRes.changes,
    cycles,
    conflictResolution,
    equipmentBreakdown: eqRes.breakdown,
    formulaTraces: formulaRes.traces,
    issues: raceRes.issues,
  };
}

/** 构造可供前端沙箱状态栏消费的只读标量快照 */
export function buildRuleStatusSnapshot(
  evaluation: RuleTurnEvaluation,
): Record<string, RuleStateScalar> {
  const snapshot: Record<string, RuleStateScalar> = {};
  for (const [key, val] of Object.entries(evaluation.effectiveValues)) {
    snapshot[key] = val;
  }
  for (const cycle of evaluation.cycles) {
    snapshot[`cycle.${cycle.cycleId}.phase`] = cycle.phaseName;
    snapshot[`cycle.${cycle.cycleId}.remaining`] = cycle.remainingInPhase;
  }
  return snapshot;
}
