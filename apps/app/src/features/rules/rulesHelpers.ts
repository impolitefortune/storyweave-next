import {
  BUILTIN_RPG_RULE_PACK_ID,
  RulePackSchema,
  validateCycleDef,
  validateRaceOverrides,
  validateStatusAttributes,
  type ConflictSource,
  type RulePack,
} from '@storyweave/core';

export interface RulesOutletContext {
  readonly pack: RulePack;
  readonly isBuiltin: boolean;
  readonly updatePack: (updater: (prev: RulePack) => RulePack) => void;
}

export const CONFLICT_SOURCE_LABELS: Record<ConflictSource, string> = {
  manual: '人工设定',
  hard_rule: '确定性硬规则',
  ai_proposal: 'AI 提案',
};

export function isBuiltinRulePackId(id: string): boolean {
  return id === BUILTIN_RPG_RULE_PACK_ID;
}

/** 创建空白自定义规则包（预置 1 项基础属性以保证开箱可保存） */
export function createBlankRulePack(id: string, now = Date.now()): RulePack {
  return {
    id,
    name: '自定义跑团规则包',
    version: '1.0.0',
    description: '适用于叙事/跑团模式的确定性数值、周期与装备规则集合。',
    attributes: [
      {
        key: 'hp',
        label: '生命',
        min: 0,
        max: 100,
        initial: 100,
        decayPerTurn: 0,
        decayGranularity: 'per_turn',
        unit: '',
      },
    ],
    races: [],
    formulas: [],
    cycles: [],
    equipments: [],
    conflictOrder: ['manual', 'hard_rule', 'ai_proposal'],
    createdAt: now,
    updatedAt: now,
  };
}

/** 克隆现有规则包为独立副本 */
export function cloneRulePack(source: RulePack, id: string, now = Date.now()): RulePack {
  return {
    ...structuredClone(source),
    id,
    name: `${source.name}（副本）`,
    createdAt: now,
    updatedAt: now,
  };
}

/** 调整冲突裁决优先级顺序 */
export function moveConflictSource(
  order: readonly ConflictSource[],
  index: number,
  direction: -1 | 1,
): ConflictSource[] {
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= order.length) return [...order];
  const copy = [...order];
  const [moved] = copy.splice(index, 1);
  if (moved) {
    copy.splice(nextIndex, 0, moved);
  }
  return copy;
}

/**
 * 全面校验规则包草稿：
 * 串联 Zod Schema、属性/种族一致性、周期等长正整数及唯一键检查。
 */
export function validateRulePackDraft(pack: RulePack): string[] {
  const errors: string[] = [];

  const schemaRes = RulePackSchema.safeParse(pack);
  if (!schemaRes.success) {
    for (const issue of schemaRes.error.issues) {
      const loc = issue.path.length > 0 ? issue.path.join('.') : 'rulePack';
      errors.push(`[${loc}] ${issue.message}`);
    }
  }

  for (const issue of validateStatusAttributes(pack.attributes)) {
    if (issue.severity === 'error') {
      errors.push(`[属性:${issue.path}] ${issue.message}`);
    }
  }

  for (const issue of validateRaceOverrides(pack.attributes, pack.races)) {
    if (issue.severity === 'error') {
      errors.push(`[种族:${issue.path}] ${issue.message}`);
    }
  }

  const seenFormulaKeys = new Set<string>();
  for (const f of pack.formulas) {
    if (seenFormulaKeys.has(f.key)) {
      errors.push(`[公式:${f.key}] 公式键重复`);
    }
    seenFormulaKeys.add(f.key);
  }

  const seenCycleIds = new Set<string>();
  for (const c of pack.cycles) {
    if (seenCycleIds.has(c.id)) {
      errors.push(`[周期:${c.id}] 周期 ID 重复`);
    }
    seenCycleIds.add(c.id);
    const check = validateCycleDef(c);
    if (!check.ok) {
      for (const msg of check.errors) {
        errors.push(`[周期:${c.name || c.id}] ${msg}`);
      }
    }
  }

  const seenEquipIds = new Set<string>();
  for (const eq of pack.equipments) {
    if (seenEquipIds.has(eq.id)) {
      errors.push(`[装备:${eq.id}] 装备 ID 重复`);
    }
    seenEquipIds.add(eq.id);
  }

  return Array.from(new Set(errors));
}

/** 校验并解析导入的规则包 JSON（赋予新 ID 防止静默覆盖既有资产） */
export function parseImportedRulePack(
  jsonText: string,
  newId: string,
  now = Date.now(),
): { readonly ok: true; readonly pack: RulePack } | { readonly ok: false; readonly error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: '导入失败：不是合法的 JSON 文件。' };
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '导入失败：JSON 根节点必须是规则包对象。' };
  }

  const candidate = {
    ...(raw as Record<string, unknown>),
    id: newId,
    createdAt: now,
    updatedAt: now,
  };

  const parsed = RulePackSchema.safeParse(candidate);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: `规则包格式校验未通过：${first ? `${first.path.join('.')} - ${first.message}` : '字段不合法'}`,
    };
  }

  const draftErrors = validateRulePackDraft(parsed.data);
  if (draftErrors.length > 0) {
    return { ok: false, error: `规则包存在冲突：${draftErrors[0]}` };
  }

  return { ok: true, pack: parsed.data };
}
