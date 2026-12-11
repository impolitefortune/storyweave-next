import { createBuiltinRpgRulePack } from '@storyweave/core';
import { describe, expect, it } from 'vitest';
import {
  cloneRulePack,
  createBlankRulePack,
  moveConflictSource,
  parseImportedRulePack,
  validateRulePackDraft,
} from './rulesHelpers';

describe('rulesHelpers', () => {
  it('内置标准冒险者规则包与空白规则包应通过全部校验', () => {
    const builtin = createBuiltinRpgRulePack(1000);
    const blank = createBlankRulePack('rp_blank', 1000);

    expect(validateRulePackDraft(builtin)).toEqual([]);
    expect(validateRulePackDraft(blank)).toEqual([]);
  });

  it('应拦截属性越界、重复键与周期不等长等非法配置', () => {
    const pack = createBuiltinRpgRulePack(1000);
    const invalid = {
      ...pack,
      attributes: [...pack.attributes, { ...pack.attributes[0]!, min: 80, max: 20, initial: 50 }],
      formulas: [...pack.formulas, { ...pack.formulas[0]! }],
      cycles: [
        {
          id: 'broken_cycle',
          name: '坏周期',
          phases: ['早', '晚'],
          durations: [2],
          offset: 0,
          unit: 'turn',
        },
      ],
    };

    const errors = validateRulePackDraft(invalid);
    expect(errors.length).toBeGreaterThanOrEqual(3);
    expect(errors.some((e) => e.includes('公式'))).toBe(true);
    expect(errors.some((e) => e.includes('周期'))).toBe(true);
  });

  it('parseImportedRulePack 应验证 JSON 并重分配全新 ID 避免覆盖既有包', () => {
    const source = createBuiltinRpgRulePack(1000);
    const okRes = parseImportedRulePack(JSON.stringify(source), 'rp_imported_99', 2000);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.pack.id).toBe('rp_imported_99');
      expect(okRes.pack.name).toBe(source.name);
      expect(okRes.pack.updatedAt).toBe(2000);
    }

    const badJson = parseImportedRulePack('{broken', 'rp_x');
    expect(badJson.ok).toBe(false);

    const badSchema = parseImportedRulePack(JSON.stringify({ name: '' }), 'rp_y');
    expect(badSchema.ok).toBe(false);
  });

  it('cloneRulePack 与 moveConflictSource 应保持不可变且边界安全', () => {
    const src = createBuiltinRpgRulePack(1000);
    const cloned = cloneRulePack(src, 'rp_copy', 3000);
    expect(cloned.id).toBe('rp_copy');
    expect(cloned.name).toContain('副本');
    expect(cloned.attributes).not.toBe(src.attributes);

    const order = ['manual', 'hard_rule', 'ai_proposal'] as const;
    expect(moveConflictSource(order, 0, -1)).toEqual(['manual', 'hard_rule', 'ai_proposal']);
    expect(moveConflictSource(order, 2, -1)).toEqual(['manual', 'ai_proposal', 'hard_rule']);
    expect(moveConflictSource(order, 2, 1)).toEqual(['manual', 'hard_rule', 'ai_proposal']);
  });
});
