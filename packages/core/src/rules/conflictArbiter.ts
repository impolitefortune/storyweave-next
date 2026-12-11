import type { RuleStateScalar } from '../types/content.js';
import type { ConflictSource, StatusAttrDef } from '../types/session.js';
import { clampAttrValue } from './statusSchema.js';

export const DEFAULT_CONFLICT_ORDER: readonly ConflictSource[] = [
  'manual',
  'hard_rule',
  'ai_proposal',
];

export interface StateChangeProposal {
  id: string;
  targetKey: string;
  value: RuleStateScalar;
  source: ConflictSource;
  reason: string;
  /** 仅用于 AI 提案之间的内部参考或观测记录，严禁用于跨来源覆盖 manual / hard_rule */
  aiConfidence?: number;
  /** 同来源内部的显式优先级（数值越大越优先，默认 0） */
  priority?: number;
  /** 提案时间戳（同来源同优先级时后到优先） */
  timestamp?: number;
}

export interface ExistingStateRecord {
  value: RuleStateScalar;
  source: ConflictSource;
}

export interface AcceptedStateChange {
  proposalId: string;
  targetKey: string;
  value: RuleStateScalar;
  rawValue: RuleStateScalar;
  clamped: boolean;
  source: ConflictSource;
  reason: string;
}

export type RejectReasonCode =
  | 'INVALID_VALUE'
  | 'LOCKED_BY_RULE'
  | 'EXISTING_HIGHER_SOURCE'
  | 'LOWER_SOURCE_PRIORITY'
  | 'OUTRANKED_SAME_SOURCE';

export interface RejectedStateChange {
  proposalId: string;
  targetKey: string;
  source: ConflictSource;
  code: RejectReasonCode;
  message: string;
  winnerProposalId?: string;
}

export interface StateConflictOptions {
  /** 冲突来源优先级，默认 ['manual', 'hard_rule', 'ai_proposal'] */
  conflictOrder?: readonly ConflictSource[];
  /** 已落盘的既有状态来源（用于保护人工或硬规则设定不被低优先级 AI 提案覆写） */
  existingStates?: Readonly<Record<string, ExistingStateRecord>>;
  /** 受规则锁定的确定性字段集合（禁止 ai_proposal 直接改写） */
  lockedKeys?: ReadonlySet<string> | readonly string[];
  /** 可选属性 Schema，用于对胜出数值执行 [min, max] 钳制 */
  attributes?: readonly StatusAttrDef[];
}

export interface ConflictResolutionResult {
  conflictOrder: ConflictSource[];
  accepted: Record<string, AcceptedStateChange>;
  rejected: RejectedStateChange[];
}

function normalizeConflictOrder(order?: readonly ConflictSource[]): ConflictSource[] {
  const result: ConflictSource[] = [];
  for (const src of order ?? DEFAULT_CONFLICT_ORDER) {
    if (!result.includes(src)) result.push(src);
  }
  for (const fallback of DEFAULT_CONFLICT_ORDER) {
    if (!result.includes(fallback)) result.push(fallback);
  }
  return result;
}

function isValidScalar(value: RuleStateScalar): boolean {
  return typeof value === 'number' ? Number.isFinite(value) : true;
}

/**
 * 确定性状态冲突裁决器：
 * 1. 严格按 conflictOrder（默认 人工 > 硬规则 > AI 提案）决胜，AI 自报 confidence 绝不可跨来源覆写；
 * 2. 保护既有高优先级落盘记录（如人工设定）不被低优先级来源覆写；
 * 3. 拦截 AI 提案直接改写规则锁定字段（如自动衰减字段）；
 * 4. 同来源内部按 priority -> (AI 内部参考 confidence) -> timestamp -> id 确定性决胜。
 */
export function resolveStateConflicts(
  proposals: readonly StateChangeProposal[],
  options: StateConflictOptions = {},
): ConflictResolutionResult {
  const conflictOrder = normalizeConflictOrder(options.conflictOrder);
  const rankOf = (src: ConflictSource): number => conflictOrder.indexOf(src);
  const lockedSet = new Set<string>(options.lockedKeys ?? []);
  const attrMap = new Map<string, StatusAttrDef>();
  for (const attr of options.attributes ?? []) {
    attrMap.set(attr.key, attr);
  }

  const byKey = new Map<string, StateChangeProposal[]>();
  const rejected: RejectedStateChange[] = [];

  for (const proposal of proposals) {
    if (!isValidScalar(proposal.value)) {
      rejected.push({
        proposalId: proposal.id,
        targetKey: proposal.targetKey,
        source: proposal.source,
        code: 'INVALID_VALUE',
        message: `提案 "${proposal.id}" 包含非有限数值`,
      });
      continue;
    }

    if (proposal.source === 'ai_proposal' && lockedSet.has(proposal.targetKey)) {
      rejected.push({
        proposalId: proposal.id,
        targetKey: proposal.targetKey,
        source: proposal.source,
        code: 'LOCKED_BY_RULE',
        message: `字段 "${proposal.targetKey}" 受确定性规则锁定，禁止 AI 提案直接改写`,
      });
      continue;
    }

    const existing = options.existingStates?.[proposal.targetKey];
    if (existing && rankOf(proposal.source) > rankOf(existing.source)) {
      rejected.push({
        proposalId: proposal.id,
        targetKey: proposal.targetKey,
        source: proposal.source,
        code: 'EXISTING_HIGHER_SOURCE',
        message: `字段 "${proposal.targetKey}" 已有更高优先级来源 (${existing.source})，驳回 ${proposal.source} 提案`,
      });
      continue;
    }

    const bucket = byKey.get(proposal.targetKey) ?? [];
    bucket.push(proposal);
    byKey.set(proposal.targetKey, bucket);
  }

  const accepted: Record<string, AcceptedStateChange> = {};

  for (const [targetKey, bucket] of byKey.entries()) {
    const sorted = [...bucket].sort((a, b) => {
      const rankDiff = rankOf(a.source) - rankOf(b.source);
      if (rankDiff !== 0) return rankDiff;
      const prioDiff = (b.priority ?? 0) - (a.priority ?? 0);
      if (prioDiff !== 0) return prioDiff;
      if (a.source === 'ai_proposal' && b.source === 'ai_proposal') {
        const confDiff = (b.aiConfidence ?? 0) - (a.aiConfidence ?? 0);
        if (confDiff !== 0) return confDiff;
      }
      const timeDiff = (b.timestamp ?? 0) - (a.timestamp ?? 0);
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

    const winner = sorted[0]!;
    const attrDef = attrMap.get(targetKey);
    const finalValue =
      typeof winner.value === 'number' && attrDef
        ? clampAttrValue(winner.value, attrDef)
        : winner.value;

    accepted[targetKey] = {
      proposalId: winner.id,
      targetKey,
      value: finalValue,
      rawValue: winner.value,
      clamped: finalValue !== winner.value,
      source: winner.source,
      reason: winner.reason,
    };

    for (let i = 1; i < sorted.length; i += 1) {
      const loser = sorted[i]!;
      const lowerSource = rankOf(loser.source) > rankOf(winner.source);
      rejected.push({
        proposalId: loser.id,
        targetKey,
        source: loser.source,
        code: lowerSource ? 'LOWER_SOURCE_PRIORITY' : 'OUTRANKED_SAME_SOURCE',
        winnerProposalId: winner.id,
        message: lowerSource
          ? `来源 ${loser.source} 优先级低于胜出提案 ${winner.id} (${winner.source})`
          : `同来源提案 ${loser.id} 优先级低于胜出提案 ${winner.id}`,
      });
    }
  }

  return { conflictOrder, accepted, rejected };
}
