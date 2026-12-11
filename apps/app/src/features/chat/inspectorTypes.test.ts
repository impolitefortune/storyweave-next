import { describe, expect, it } from 'vitest';
import { describeAgentRole, formatConflictSource, parseRuleSettlementView } from './inspectorTypes';

describe('inspectorTypes', () => {
  it('空值或非对象应安全返回 null', () => {
    expect(parseRuleSettlementView(null)).toBeNull();
    expect(parseRuleSettlementView(undefined)).toBeNull();
  });

  it('应完整解析规则结算快照中的属性对比、衰减、周期、冲突裁决、公式与行动拦截', () => {
    const raw: Record<string, unknown> = {
      turn: 3,
      baseValues: { hp: 85, stamina: 15 },
      effectiveValues: { hp: 85, stamina: 25, readiness: 64 },
      decayChanges: [
        {
          key: 'stamina',
          label: '体力',
          previous: 20,
          next: 15,
          delta: -5,
          clamped: false,
          thresholdCrossed: true,
          thresholdLabel: '精疲力竭',
        },
      ],
      cycles: [
        {
          cycleId: 'day_night',
          cycleName: '昼夜节律',
          phaseName: '黄昏',
          remainingInPhase: 1,
          totalPeriod: 8,
          cycleNumber: 1,
        },
      ],
      conflictResolution: {
        conflictOrder: ['manual', 'hard_rule', 'ai_proposal'],
        accepted: {
          hp: {
            targetKey: 'hp',
            source: 'hard_rule',
            value: 85,
            clamped: false,
            reason: '陷阱扣血',
          },
        },
        rejected: [
          {
            targetKey: 'stamina',
            source: 'ai_proposal',
            code: 'LOCKED_BY_RULE',
            message: '锁定属性不允许 AI 直接覆盖',
          },
        ],
      },
      formulaTraces: [
        {
          key: 'readiness',
          targetKey: 'readiness',
          expression: 'round(hp * 0.5 + stamina * 0.5)',
          ok: true,
          value: 64,
          warnings: [],
        },
      ],
      actionIntent: { type: 'move', targetLocationId: 'loc_vault' },
      actionVerdict: {
        allowed: false,
        kind: 'BLOCKED_MOVE',
        message: '北翼密室尚未解锁',
        matchedRuleId: 'rule_lock_vault',
      },
      issues: [],
    };

    const view = parseRuleSettlementView(raw);
    expect(view).not.toBeNull();
    expect(view?.turn).toBe(3);
    expect(view?.statRows).toEqual([
      { key: 'hp', base: 85, effective: 85 },
      { key: 'stamina', base: 15, effective: 25 },
      { key: 'readiness', effective: 64 },
    ]);
    expect(view?.decayChanges[0]?.thresholdCrossed).toBe(true);
    expect(view?.cycles[0]?.phaseName).toBe('黄昏');
    expect(view?.acceptedChanges).toHaveLength(1);
    expect(view?.rejectedChanges[0]?.code).toBe('LOCKED_BY_RULE');
    expect(view?.formulaTraces[0]?.value).toBe(64);
    expect(view?.actionIntent?.summary).toContain('loc_vault');
    expect(view?.actionVerdict?.allowed).toBe(false);
  });

  it('应准确映射 Agent 角色阶段与冲突来源中文标签', () => {
    expect(describeAgentRole('rule_arbiter').label).toBe('规则裁决代理');
    expect(describeAgentRole('director').stage).toBe('导演阶段');
    expect(describeAgentRole('narrator').label).toBe('独立旁白代理');
    expect(describeAgentRole('character:林晚').label).toBe('角色 · 林晚');
    expect(describeAgentRole('tool:roll_dice_or_draw')).toEqual({
      label: '工具 · roll_dice_or_draw',
      stage: '工具调用',
    });
    expect(formatConflictSource('hard_rule')).toBe('硬规则');
  });
});
