import { describe, expect, it } from 'vitest';
import {
  RulePackSchema,
  advanceCycle,
  arbitrateAction,
  arbitrateMove,
  buildRaceOverrideMatrix,
  buildRuleStatusSnapshot,
  clampAttrValue,
  compareNumber,
  computeEquipmentStats,
  createLinearAttrModifier,
  createThresholdInfluenceModifier,
  evalFormula,
  evaluateChance,
  evaluateCycle,
  evaluateFormula,
  evaluateFormulaList,
  evaluateRuleCondition,
  evaluateRuleTurn,
  extractFormulaVariables,
  extractMoveTargetFromText,
  initializeCharacterStatus,
  isNightTime,
  matchKeywordSafely,
  normalizeCycleDurations,
  resolveEquipmentModifiers,
  resolveRaceAttributes,
  resolveStateConflicts,
  tickDecay,
  tickDecayForEntities,
  validateCycleDef,
  validateEquippedSlots,
  validateRaceOverrides,
  validateStatusAttributes,
  type EquipmentDef,
  type LocationNode,
  type RaceOverride,
  type StatusAttrDef,
  type WorldHardRule,
} from '@storyweave/core';

const NOW = 1_730_000_000_000;

const BASE_ATTRS: StatusAttrDef[] = [
  {
    key: 'hp',
    label: '生命值',
    min: 0,
    max: 100,
    initial: 80,
    decayPerTurn: 0,
    decayGranularity: 'per_turn',
    thresholdValue: 25,
    thresholdLabel: '濒危',
    unit: 'HP',
  },
  {
    key: 'stamina',
    label: '体力',
    min: 0,
    max: 100,
    initial: 60,
    decayPerTurn: 5,
    decayGranularity: 'per_turn',
    thresholdValue: 50,
    thresholdLabel: '疲惫',
    unit: 'SP',
  },
  {
    key: 'sanity',
    label: '理智',
    min: -50,
    max: 100,
    initial: 50,
    decayPerTurn: -2,
    decayGranularity: 'per_world_time',
    unit: 'SAN',
  },
];

describe('3.1 FormulaEngine：安全算术求值与 P0 加固', () => {
  it('支持四则优先级、括号、一元符号、小数、中文变量名及全部内置函数', () => {
    expect(evalFormula('1 + 2 * 3 - (4 / 2)')).toBe(5);
    expect(evalFormula('-.5 + +1.5')).toBe(1);
    expect(evalFormula('生命 * 0.5 + 攻击力', { 生命: 100, 攻击力: 25 })).toBe(75);
    expect(evalFormula('MIN(10, 3, 7) + MAX(1, 9, 4)')).toBe(12);
    expect(evalFormula('abs(-7.5) + floor(2.9) + ceil(2.1) + round(2.5)')).toBe(15.5);
    expect(evalFormula('clamp(120, 0, 100)')).toBe(100);
    expect(evalFormula('clamp(-5, 0, 100)')).toBe(0);
    expect(evalFormula('-0')).toBe(0);
  });

  it('[P0 回归] clamp(v, lo, hi) 上下界反转绝不抛异常崩溃，支持自动归一化告警与严格报错双策略', () => {
    const normalized = evaluateFormula('clamp(50, 100, 10)');
    expect(normalized.ok).toBe(true);
    if (normalized.ok) {
      expect(normalized.value).toBe(50);
      expect(normalized.warnings[0]).toContain('上下界反转');
    }
    expect(evalFormula('clamp(150, 100, 10)')).toBe(100);
    expect(evalFormula('clamp(-20, 100, 10)')).toBe(10);

    const strictErr = evaluateFormula('clamp(50, 100, 10)', {}, { reversedClamp: 'error' });
    expect(strictErr.ok).toBe(false);
    if (!strictErr.ok) {
      expect(strictErr.code).toBe('REVERSED_CLAMP_BOUNDS');
    }
  });

  it('[P0 回归] 拦截深层括号嵌套、连续一元运算符栈溢出、超长表达式与超多 Token', () => {
    const deepParens = `${'('.repeat(80)}1${')'.repeat(80)}`;
    const parenRes = evaluateFormula(deepParens, {}, { maxDepth: 32 });
    expect(parenRes.ok).toBe(false);
    if (!parenRes.ok) expect(parenRes.code).toBe('MAX_DEPTH_EXCEEDED');

    const deepUnary = `${'-'.repeat(70)}1`;
    const unaryRes = evaluateFormula(deepUnary, {}, { maxDepth: 32 });
    expect(unaryRes.ok).toBe(false);
    if (!unaryRes.ok) expect(unaryRes.code).toBe('MAX_DEPTH_EXCEEDED');

    const deepFn = `${'abs('.repeat(20)}1${')'.repeat(20)}`;
    const fnRes = evaluateFormula(deepFn, {}, { maxDepth: 10 });
    expect(fnRes.ok).toBe(false);
    if (!fnRes.ok) expect(fnRes.code).toBe('MAX_DEPTH_EXCEEDED');

    const tooLong = evaluateFormula('1+'.repeat(300) + '1', {}, { maxLength: 500 });
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.code).toBe('EXPRESSION_TOO_LONG');

    const tooManyTokens = evaluateFormula('1+1+1+1+1+1', {}, { maxTokens: 5 });
    expect(tooManyTokens.ok).toBe(false);
    if (!tooManyTokens.ok) expect(tooManyTokens.code).toBe('EXPRESSION_TOO_COMPLEX');
  });

  it('[P0 回归] 严格校验函数参数个数、未知函数、原型链变量、除零与非有限数', () => {
    // 旧版 abs(1, 2) 静默丢弃多余参数，新版必须报错
    const extraArg = evaluateFormula('abs(1, 2)');
    expect(extraArg.ok).toBe(false);
    if (!extraArg.ok) expect(extraArg.code).toBe('INVALID_ARITY');

    expect(evaluateFormula('clamp(1, 2)').ok).toBe(false);
    expect(evaluateFormula('min()').ok).toBe(false);
    expect(evaluateFormula('pow(2, 3)').ok).toBe(false);
    expect(evaluateFormula('   ').ok).toBe(false);
    expect(evaluateFormula('1.2.3').ok).toBe(false);
    expect(evaluateFormula('1 @ 2').ok).toBe(false);
    expect(evaluateFormula('1 + (2').ok).toBe(false);
    expect(evaluateFormula('1 2').ok).toBe(false);
    expect(evaluateFormula('min(1 2)').ok).toBe(false);
    expect(evaluateFormula(')').ok).toBe(false);
    expect(evaluateFormula('1e400').ok).toBe(false);

    // 防止原型链属性被当作已定义变量
    const protoVar = evaluateFormula('toString + 1', {});
    expect(protoVar.ok).toBe(false);
    if (!protoVar.ok) expect(protoVar.code).toBe('UNKNOWN_VARIABLE');

    const nanVar = evaluateFormula('x + 1', { x: Number.NaN });
    expect(nanVar.ok).toBe(false);
    if (!nanVar.ok) expect(nanVar.code).toBe('NON_FINITE_VARIABLE');

    const overflow = evaluateFormula('1e308 * 10');
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.code).toBe('NON_FINITE_RESULT');

    const divZeroDefault = evaluateFormula('10 / 0');
    expect(divZeroDefault.ok).toBe(true);
    if (divZeroDefault.ok) {
      expect(divZeroDefault.value).toBe(0);
      expect(divZeroDefault.warnings.length).toBeGreaterThan(0);
    }

    const divZeroStrict = evaluateFormula('10 / 0', {}, { divisionByZero: 'error' });
    expect(divZeroStrict.ok).toBe(false);
    if (!divZeroStrict.ok) expect(divZeroStrict.code).toBe('DIVISION_BY_ZERO');
  });

  it('支持变量提取与链式批量公式求值且不污染原始变量表', () => {
    const extracted = extractFormulaVariables('clamp(hp * 0.5 + atk + hp, 0, max_hp)');
    expect(extracted).toEqual({ ok: true, variables: ['hp', 'atk', 'max_hp'] });
    expect(extractFormulaVariables('1 $ 2').ok).toBe(false);

    const base = { hp: 80, atk: 20 };
    const batch = evaluateFormulaList(
      [
        { key: 'power', expression: 'hp * 0.5 + atk', description: '战力' },
        { key: 'rating', targetKey: 'final_rating', expression: 'power * 2', description: '评级' },
        { key: 'broken', expression: 'missing_var + 1', description: '错误公式' },
      ],
      base,
    );
    expect(base).toEqual({ hp: 80, atk: 20 });
    expect(batch.values.power).toBe(60);
    expect(batch.values.final_rating).toBe(120);
    expect(batch.traces).toHaveLength(3);
    expect(batch.traces[2]?.ok).toBe(false);
    expect(batch.traces[2]?.code).toBe('UNKNOWN_VARIABLE');
  });
});

describe('3.2 StatusSchema & RaceOverride：强类型校验与种族覆写', () => {
  const elfRace: RaceOverride = {
    raceId: 'elf',
    name: '森精灵',
    attrOverrides: {
      hp: { max: 140, initial: 110 },
      stamina: { min: 10, max: 50 }, // 原 initial=60 超出新上限，自动钳制为 50
    },
  };

  it('[P0 回归] clampAttrValue 严格遵守 [min, max]，不锁死正下限或全负区间', () => {
    expect(clampAttrValue(5, { min: 10, max: 50, initial: 20 })).toBe(10);
    expect(clampAttrValue(-20, { min: -50, max: -10, initial: -25 })).toBe(-20);
    expect(clampAttrValue(0, { min: -50, max: -10, initial: -25 })).toBe(-10);
    expect(clampAttrValue(Number.NaN, { min: 0, max: 100, initial: 42 })).toBe(42);
    expect(clampAttrValue(50, { min: 100, max: 10, initial: 50 })).toBe(50);
  });

  it('校验重复属性键、重复种族 ID、未知属性键、反转边界与越界初值', () => {
    const dupIssues = validateStatusAttributes([
      BASE_ATTRS[0]!,
      { ...BASE_ATTRS[0]!, thresholdValue: 999 },
      { ...BASE_ATTRS[0]!, key: 'bad', min: 50, max: 10, initial: 20 },
    ]);
    expect(dupIssues.some((i) => i.code === 'DUPLICATE_ATTR_KEY')).toBe(true);
    expect(dupIssues.some((i) => i.code === 'THRESHOLD_OUT_OF_RANGE')).toBe(true);
    expect(dupIssues.some((i) => i.code === 'INVALID_ATTR_DEF')).toBe(true);

    const raceIssues = validateRaceOverrides(BASE_ATTRS, [
      elfRace,
      elfRace,
      {
        raceId: 'broken-race',
        name: '异常种族',
        attrOverrides: {
          ghost_key: { max: 200 },
          hp: { min: 90, max: 100, initial: 50 }, // 覆写初值 < 覆写 min
          stamina: { min: 120 }, // 覆写 min > 原 max(100)
        },
      },
    ]);
    expect(raceIssues.some((i) => i.code === 'DUPLICATE_RACE_ID')).toBe(true);
    expect(raceIssues.some((i) => i.code === 'UNKNOWN_OVERRIDE_ATTR')).toBe(true);
    expect(raceIssues.some((i) => i.code === 'OVERRIDE_INITIAL_OUT_OF_RANGE')).toBe(true);
    expect(raceIssues.some((i) => i.code === 'REVERSED_EFFECTIVE_BOUNDS')).toBe(true);
  });

  it('[P0 回归] initializeCharacterStatus 先执行种族覆写再初始化并钳制角色初始状态，且提供编辑器对比矩阵', () => {
    const resolved = resolveRaceAttributes(BASE_ATTRS, elfRace);
    expect(resolved.ok).toBe(true);
    expect(resolved.issues.some((i) => i.code === 'INITIAL_AUTO_CLAMPED')).toBe(true);

    const init = initializeCharacterStatus(BASE_ATTRS, {
      race: elfRace,
      characterInitialState: { hp: 135, stamina: 999, note: 'ignored-string' },
    });
    expect(init.schema.find((a) => a.key === 'hp')?.max).toBe(140);
    expect(init.values.hp).toBe(135); // 不再被未覆写的旧上限 100 截断
    expect(init.values.stamina).toBe(50); // 被种族新上限 50 严格钳制
    expect(init.values.sanity).toBe(50);

    const matrix = buildRaceOverrideMatrix(BASE_ATTRS, elfRace);
    expect(matrix).toHaveLength(3);
    expect(matrix[0]?.overriddenFields).toEqual({ min: false, max: true, initial: true });
    expect(matrix[1]?.effective).toEqual({ min: 10, max: 50, initial: 50 });

    const invalidMatrix = buildRaceOverrideMatrix(BASE_ATTRS, {
      raceId: 'bad',
      name: '错界',
      attrOverrides: {
        hp: { min: 150, max: 120 },
        stamina: { min: 20, max: 60, initial: 90 },
      },
    });
    expect(invalidMatrix[0]?.valid).toBe(false);
    expect(invalidMatrix[0]?.error).toBeTruthy();
    expect(invalidMatrix[1]?.valid).toBe(false);
    expect(invalidMatrix[1]?.error).toContain('超出有效区间');

    // 无种族覆写与非法种族对象（Zod 拒绝空 ID/空名称）及极端 NaN 兜底
    expect(resolveRaceAttributes(BASE_ATTRS, null).ok).toBe(true);
    expect(buildRaceOverrideMatrix(BASE_ATTRS, null)[0]?.overriddenFields.max).toBe(false);
    const badRace = resolveRaceAttributes(BASE_ATTRS, {
      raceId: '',
      name: '',
      attrOverrides: {},
    });
    expect(badRace.ok).toBe(false);
    expect(badRace.issues.some((i) => i.code === 'INVALID_RACE_DEF')).toBe(true);
    expect(clampAttrValue(Number.NaN, { min: 10, max: 50, initial: Number.NaN })).toBe(10);
  });
});

describe('3.3 DecayEngine、CycleEngine 与 EquipmentEngine：核心修复与边界验证', () => {
  it('DecayEngine 支持衰减、自然恢复、多粒度、浮点去毛刺与单向低阈值穿越，并统一覆盖全部实体', () => {
    const res1 = tickDecay(BASE_ATTRS, { hp: 80, stamina: 54, sanity: 50 });
    expect(res1.nextValues.stamina).toBe(49);
    expect(res1.changes).toHaveLength(1);
    expect(res1.changes[0]).toMatchObject({
      key: 'stamina',
      previous: 54,
      next: 49,
      delta: -5,
      thresholdCrossed: true,
      thresholdLabel: '疲惫',
    });

    // 已低于阈值后再次衰减不应重复触发 thresholdCrossed
    const res2 = tickDecay(BASE_ATTRS, res1.nextValues);
    expect(res2.nextValues.stamina).toBe(44);
    expect(res2.changes[0]?.thresholdCrossed).toBe(false);

    // 缺失基础值回退 initial；已触底（delta=0）跳过不产生空变更
    const fallbackInit = tickDecay(BASE_ATTRS, {});
    expect(fallbackInit.nextValues.stamina).toBe(55);
    const atFloor = tickDecay(BASE_ATTRS, { stamina: 0 });
    expect(atFloor.nextValues.stamina).toBe(0);
    expect(atFloor.changes).toEqual([]);

    // 跨小时世界时间粒度触发理智恢复（decayPerTurn = -2）
    const worldTick = tickDecay(
      BASE_ATTRS,
      { hp: 80, stamina: 44, sanity: 98 },
      { granularity: 'per_world_time', factor: 2 },
    );
    expect(worldTick.nextValues.sanity).toBe(100);
    expect(worldTick.changes[0]?.clamped).toBe(true);

    // 关闭或 factor <= 0 不变
    expect(tickDecay(BASE_ATTRS, { stamina: 50 }, { enabled: false }).changes).toEqual([]);
    expect(tickDecay(BASE_ATTRS, { stamina: 50 }, { factor: 0 }).changes).toEqual([]);

    // 批量接口统一处理玩家与 NPC
    const batch = tickDecayForEntities([
      { entityId: 'player', attributes: BASE_ATTRS, values: { stamina: 60 } },
      { entityId: 'npc-1', attributes: BASE_ATTRS, values: { stamina: 3 } },
    ]);
    expect(batch[0]?.nextValues.stamina).toBe(55);
    expect(batch[1]?.nextValues.stamina).toBe(0);
    expect(batch[1]?.changes[0]?.clamped).toBe(true);
  });

  it('[P0 回归] CycleEngine 根治空 durations 死锁、短 durations 补齐与负回合循环', () => {
    // 即使绕过 Zod 传入空 durations=[]，也绝不能卡死在第 0 期
    const emptyFixed = normalizeCycleDurations(['黎明', '正午', '黄昏', '深夜'], []);
    expect(emptyFixed.durations).toEqual([1, 1, 1, 1]);
    expect(emptyFixed.totalPeriod).toBe(4);
    expect(emptyFixed.repaired).toBe(true);

    const legacyCycle = {
      id: 'day',
      name: '昼夜',
      phases: ['黎明', '正午', '黄昏', '深夜'],
      durations: [],
      unit: 'turn',
    };
    expect(evaluateCycle(legacyCycle, 1).phaseIndex).toBe(0);
    expect(evaluateCycle(legacyCycle, 2).phaseIndex).toBe(1);
    expect(evaluateCycle(legacyCycle, 3).phaseIndex).toBe(2);
    expect(evaluateCycle(legacyCycle, 4).phaseIndex).toBe(3);
    expect(evaluateCycle(legacyCycle, 5).phaseIndex).toBe(0);

    // 短 durations 自动补齐、长 durations 截断、<=0 与小数归一化
    const shortFixed = normalizeCycleDurations(['春', '夏', '秋'], [2]);
    expect(shortFixed.durations).toEqual([2, 1, 1]);
    const messyFixed = normalizeCycleDurations(['甲', '乙'], [2.8, 0, 9]);
    expect(messyFixed.durations).toEqual([2, 1]);

    // 正常不等长周期 + offset + 负回合正模 + advanceCycle
    const moon = {
      id: 'moon',
      name: '月相',
      phases: ['新月', '盈月', '满月'],
      durations: [2, 3, 1],
      offset: 0,
      unit: 'day',
    };
    expect(validateCycleDef(moon).ok).toBe(true);
    expect(validateCycleDef({ ...moon, durations: [] }).ok).toBe(false);

    expect(evaluateCycle(moon, 1)).toMatchObject({ phaseIndex: 0, remainingInPhase: 2 });
    expect(evaluateCycle(moon, 2)).toMatchObject({ phaseIndex: 0, remainingInPhase: 1 });
    expect(evaluateCycle(moon, 3)).toMatchObject({ phaseIndex: 1, remainingInPhase: 3 });
    expect(evaluateCycle(moon, 6)).toMatchObject({ phaseIndex: 2, remainingInPhase: 1 });
    expect(evaluateCycle(moon, 0)).toMatchObject({ phaseIndex: 2, remainingInPhase: 1 });

    const adv = advanceCycle(moon, 2, 5);
    expect(adv.previous.phaseIndex).toBe(0);
    expect(adv.current.phaseIndex).toBe(0);
    expect(adv.wrappedCycle).toBe(true);
    expect(adv.enteredPhases).toEqual([1, 2, 0]);

    expect(() => normalizeCycleDurations([], [])).toThrow();
    expect(() => evaluateCycle(moon, Number.NaN)).toThrow();
  });

  it('[P0 回归] EquipmentEngine 正确区分 FLAT/PERCENT、严格顺序无关、支持停用开关、空档位覆盖与 Schema 钳制', () => {
    const armor: EquipmentDef = {
      id: 'eq-armor',
      name: '秘银甲',
      slot: 'armor',
      modifiers: [{ attrKey: 'hp', value: 15, unit: 'PERCENT' }],
      variants: {
        overdrive: [{ attrKey: 'hp', value: 25, unit: 'PERCENT' }],
        // 显式空档位必须真实清空基础修正
        stealth: [],
      },
    };
    const amulet: EquipmentDef = {
      id: 'eq-amulet',
      name: '生命护符',
      slot: 'accessory',
      modifiers: [
        { attrKey: 'hp', value: 10, unit: 'FLAT' },
        { attrKey: 'hp', value: 10, unit: 'PERCENT' },
      ],
      variants: {},
    };

    // base=200，秘银甲 +15% + 护符 +10% (+25% 线性合计=250) + 护符 FLAT +10 => 260
    // 旧版忽略单位错算为 200+15+10+10=235；旧版顺序叠加错算为 200*1.15*1.1+10=263
    const orderAB = computeEquipmentStats({ hp: 200 }, [
      { equipment: armor },
      { equipment: amulet },
    ]);
    const orderBA = computeEquipmentStats({ hp: 200 }, [
      { equipment: amulet },
      { equipment: armor },
    ]);
    expect(orderAB.values.hp).toBe(260);
    expect(orderBA.values.hp).toBe(260);
    expect(orderAB.breakdown.hp).toMatchObject({
      base: 200,
      flatSum: 10,
      percentSum: 25,
      unclampedEffective: 260,
      effective: 260,
    });

    // flat_then_percent 模式同样顺序无关：(200 + 10) * 1.25 = 262.5
    const flatFirst = computeEquipmentStats(
      { hp: 200 },
      [{ equipment: armor }, { equipment: amulet }],
      { stackMode: 'flat_then_percent' },
    );
    expect(flatFirst.values.hp).toBe(262.5);

    // 显式空档位 stealth 覆盖基础 +15% 为无修正
    expect(resolveEquipmentModifiers(armor, 'stealth').modifiers).toEqual([]);
    const stealthStats = computeEquipmentStats({ hp: 200 }, [
      { equipment: armor, activeVariant: 'stealth' },
    ]);
    expect(stealthStats.values.hp).toBe(200);

    // 停用装备 enabled=false 不生效
    const poweredOff = computeEquipmentStats({ hp: 200 }, [{ equipment: armor, enabled: false }]);
    expect(poweredOff.values.hp).toBe(200);

    // 提供属性 Schema 时按 [min, max] 钳制
    const clamped = computeEquipmentStats(
      { hp: 90 },
      [{ equipment: armor, activeVariant: 'overdrive' }],
      { attributes: BASE_ATTRS },
    );
    expect(clamped.values.hp).toBe(100);
    expect(clamped.breakdown.hp?.clamped).toBe(true);

    // 槽位冲突校验
    const conflicts = validateEquippedSlots([
      { equipment: armor },
      { equipment: { ...armor, id: 'eq-armor-2', name: '重甲' } },
      { equipment: { ...armor, id: 'eq-armor-off', name: '备用甲' }, enabled: false },
    ]);
    expect(conflicts).toEqual([
      { slot: 'armor', limit: 1, equipmentIds: ['eq-armor', 'eq-armor-2'] },
    ]);
  });
});

describe('3.4 ChanceEngine、ConflictArbiter 与 ActionArbiter：概率原因链与确定性裁决', () => {
  it('[P0 回归] ChanceEngine 可扩展修正链、不提前截断 base、拒绝负骰值且绝不漏记 base=100 场景', () => {
    // base=120 叠 -30 应等于 90（旧版先截成 100 再减 30 错得 70）
    const highBase = evaluateChance({
      baseChance: 120,
      modifiers: [
        { source: 'equipment', label: '沉重盔甲', delta: -30 },
        { source: 'zero_skip', label: '无影响', delta: 0 },
      ],
      dice: 85,
    });
    expect(highBase.rawTotal).toBe(90);
    expect(highBase.finalChance).toBe(90);
    expect(highBase.hit).toBe(true);
    expect(highBase.ignoredModifiers).toHaveLength(1);
    expect(highBase.reasonSummary).toContain('基础 120%');
    expect(highBase.reasonSummary).toContain('沉重盔甲(equipment) -30%');

    // base=100 被装备与周期扣到 70 且未命中时仍输出完整原因链
    const reducedHundred = evaluateChance({
      baseChance: 100,
      modifiers: [
        { source: 'equipment', label: '防护罩', delta: -20 },
        { source: 'cycle', label: '平静期', delta: -10 },
      ],
      dice: 75,
    });
    expect(reducedHundred.finalChance).toBe(70);
    expect(reducedHundred.hit).toBe(false);
    expect(reducedHundred.reasons.length).toBeGreaterThanOrEqual(4);

    // 0% 与 100% 边界、负数钳制以及 rng 注入
    expect(evaluateChance({ baseChance: 0, dice: 0 }).hit).toBe(false);
    const negClamped = evaluateChance({ baseChance: -20, dice: 0 });
    expect(negClamped.finalChance).toBe(0);
    expect(negClamped.hit).toBe(false);
    expect(negClamped.reasonSummary).toContain('钳制 -20% -> 0%');
    expect(evaluateChance({ baseChance: 150, dice: 99 }).hit).toBe(true);
    expect(evaluateChance({ baseChance: 50, rng: () => 0.49 }).hit).toBe(true);
    expect(evaluateChance({ baseChance: 50, rng: () => 0.5 }).hit).toBe(false);

    // 严格拒绝负骰值、>=100 与非法 rng
    expect(() => evaluateChance({ baseChance: 0, dice: -1 })).toThrow(RangeError);
    expect(() => evaluateChance({ baseChance: 50, dice: 100 })).toThrow(RangeError);
    expect(() => evaluateChance({ baseChance: 50, rng: () => 1 })).toThrow(RangeError);
    expect(() => evaluateChance({ baseChance: Number.NaN, dice: 10 })).toThrow(RangeError);

    // 辅助修正构造器：四舍五入、空/非有限分支与全比较符
    expect(
      createLinearAttrModifier({
        id: 'lin-1',
        label: '体能偏低',
        attrValue: 45,
        anchor: 60,
        weight: 0.5,
      }),
    ).toMatchObject({ id: 'lin-1', delta: 8 });
    expect(
      createLinearAttrModifier({ label: '无偏离', attrValue: 60, anchor: 60, weight: 0.5 }),
    ).toBeNull();
    expect(
      createLinearAttrModifier({ label: '异常值', attrValue: Number.NaN, anchor: 60, weight: 0.5 }),
    ).toBeNull();

    expect(compareNumber(20, 'lt', 30)).toBe(true);
    expect(compareNumber(30, 'lte', 30)).toBe(true);
    expect(compareNumber(40, 'gt', 30)).toBe(true);
    expect(compareNumber(30, 'gte', 30)).toBe(true);
    expect(compareNumber(30, 'eq', 30)).toBe(true);
    expect(compareNumber(Number.NaN, 'eq', 30)).toBe(false);
    expect(
      createThresholdInfluenceModifier({
        id: 'th-1',
        label: '低理智惊恐',
        attrValue: 20,
        comparator: 'lte',
        threshold: 20,
        delta: 15,
      }),
    ).toMatchObject({ id: 'th-1', delta: 15 });
    expect(
      createThresholdInfluenceModifier({
        label: '零增益跳过',
        attrValue: 20,
        comparator: 'lte',
        threshold: 20,
        delta: 0,
      }),
    ).toBeNull();
    expect(
      createThresholdInfluenceModifier({
        label: '未达阈值',
        attrValue: 25,
        comparator: 'lte',
        threshold: 20,
        delta: 15,
      }),
    ).toBeNull();
  });

  it('[P0 回归] ConflictArbiter 严格执行 人工 > 硬规则 > AI 提案，同来源按优先级/置信度/时间/ID 确定性决胜', () => {
    const res = resolveStateConflicts(
      [
        {
          id: 'p-ai-high',
          targetKey: 'trust',
          value: 99,
          source: 'ai_proposal',
          aiConfidence: 1.0,
          reason: 'AI 自报满分置信度试图篡改人工关系',
        },
        {
          id: 'p-manual',
          targetKey: 'trust',
          value: 20,
          source: 'manual',
          reason: '玩家手工锁定当前关系',
        },
        {
          id: 'p-ai-locked',
          targetKey: 'stamina',
          value: 100,
          source: 'ai_proposal',
          aiConfidence: 0.99,
          reason: 'AI 试图直接篡改自动衰减体力',
        },
        {
          id: 'p-ai-existing',
          targetKey: 'attitude',
          value: '热恋',
          source: 'ai_proposal',
          aiConfidence: 0.95,
          reason: 'AI 试图覆盖既有人工设定',
        },
        {
          id: 'p-rule-hp',
          targetKey: 'hp',
          value: 180,
          source: 'hard_rule',
          reason: '硬规则治疗（超上限需钳制）',
        },
        {
          id: 'p-ai-hp',
          targetKey: 'hp',
          value: 50,
          source: 'ai_proposal',
          aiConfidence: 1.0,
          reason: 'AI 提议扣血',
        },
        {
          id: 'p-nan',
          targetKey: 'hp',
          value: Number.NaN,
          source: 'manual',
          reason: '异常数值',
        },
      ],
      {
        existingStates: {
          attitude: { value: '警惕', source: 'manual' },
        },
        lockedKeys: ['stamina'],
        attributes: BASE_ATTRS,
      },
    );

    expect(res.accepted.trust).toMatchObject({
      proposalId: 'p-manual',
      value: 20,
      source: 'manual',
    });
    expect(res.accepted.hp).toMatchObject({
      proposalId: 'p-rule-hp',
      value: 100,
      rawValue: 180,
      clamped: true,
      source: 'hard_rule',
    });
    expect(res.accepted.stamina).toBeUndefined();
    expect(res.accepted.attitude).toBeUndefined();

    expect(res.rejected.find((r) => r.proposalId === 'p-ai-high')?.code).toBe(
      'LOWER_SOURCE_PRIORITY',
    );
    expect(res.rejected.find((r) => r.proposalId === 'p-ai-locked')?.code).toBe('LOCKED_BY_RULE');
    expect(res.rejected.find((r) => r.proposalId === 'p-ai-existing')?.code).toBe(
      'EXISTING_HIGHER_SOURCE',
    );
    expect(res.rejected.find((r) => r.proposalId === 'p-nan')?.code).toBe('INVALID_VALUE');

    // 同来源内部决胜：priority -> aiConfidence（仅 AI 间）-> timestamp -> id，且不完整 conflictOrder 自动补全
    const sameSrc = resolveStateConflicts(
      [
        {
          id: 'ai-b',
          targetKey: 'mood',
          value: 'B',
          source: 'ai_proposal',
          priority: 1,
          aiConfidence: 0.7,
          timestamp: 10,
          reason: '低置信',
        },
        {
          id: 'ai-a',
          targetKey: 'mood',
          value: 'A',
          source: 'ai_proposal',
          priority: 1,
          aiConfidence: 0.9,
          timestamp: 10,
          reason: '高置信',
        },
        {
          id: 'ai-p',
          targetKey: 'mood',
          value: 'P',
          source: 'ai_proposal',
          priority: 5,
          aiConfidence: 0.2,
          timestamp: 5,
          reason: '显式高优先级',
        },
        {
          id: 'm-2',
          targetKey: 'title',
          value: 'T2',
          source: 'manual',
          timestamp: 20,
          reason: '较新',
        },
        {
          id: 'm-1',
          targetKey: 'title',
          value: 'T1',
          source: 'manual',
          timestamp: 10,
          reason: '较旧',
        },
        {
          id: 'r-b',
          targetKey: 'flag',
          value: false,
          source: 'hard_rule',
          timestamp: 10,
          reason: 'B',
        },
        {
          id: 'r-a',
          targetKey: 'flag',
          value: true,
          source: 'hard_rule',
          timestamp: 10,
          reason: 'A',
        },
      ],
      { conflictOrder: ['hard_rule'] },
    );
    expect(sameSrc.conflictOrder).toEqual(['hard_rule', 'manual', 'ai_proposal']);
    expect(sameSrc.accepted.mood?.proposalId).toBe('ai-p');
    expect(sameSrc.accepted.title?.proposalId).toBe('m-2');
    expect(sameSrc.accepted.flag?.proposalId).toBe('r-a');
    expect(sameSrc.rejected.every((r) => r.code === 'OUTRANKED_SAME_SOURCE')).toBe(true);
  });

  it('[P0 回归] ActionArbiter 强制校验 RuleCondition、修复负时间/非数字危险度、淘汰脆弱子串误杀并统一移动闸门', () => {
    // 负时间正模：-60 分钟即 23:00（夜晚），-600 分钟即 14:00（白天）
    expect(isNightTime(-60)).toBe(true);
    expect(isNightTime(-600)).toBe(false);
    expect(isNightTime(12 * 60)).toBe(false);
    expect(isNightTime(20 * 60)).toBe(true);
    expect(isNightTime(Number.NaN)).toBe(false);

    // 规则条件全分支求值（always/location/time/danger/any/not，非数字 danger 不降级为 0）
    expect(evaluateRuleCondition({ type: 'always' }, {})).toBe(true);
    expect(evaluateRuleCondition({ type: 'location' }, { locationId: 'market' })).toBe(false);
    expect(
      evaluateRuleCondition({ type: 'location', locationId: 'market' }, { locationId: 'forest' }),
    ).toBe(false);
    expect(
      evaluateRuleCondition({ type: 'location', locationName: '集市' }, { locationName: '森林' }),
    ).toBe(false);
    expect(
      evaluateRuleCondition(
        { type: 'location', locationId: 'market', locationName: '集市' },
        { locationId: 'market', locationName: '集市' },
      ),
    ).toBe(true);
    expect(evaluateRuleCondition({ type: 'time', period: 'day' }, {})).toBe(false);
    expect(
      evaluateRuleCondition({ type: 'time', period: 'day' }, { worldTimeMinutes: 10 * 60 }),
    ).toBe(true);
    expect(evaluateRuleCondition({ type: 'danger', minDanger: 5 }, { danger: Number.NaN })).toBe(
      false,
    );
    expect(evaluateRuleCondition({ type: 'danger', minDanger: 5 }, { danger: 6 })).toBe(true);
    expect(
      evaluateRuleCondition(
        {
          type: 'all',
          conditions: [
            { type: 'time', period: 'night' },
            { type: 'layer', layer: 'underground' },
            { type: 'tag', tag: 'cursed' },
            { type: 'attr', attrKey: 'sanity', comparator: 'lt', value: 40 },
            {
              type: 'any',
              conditions: [
                { type: 'tag', tag: 'missing' },
                { type: 'not', condition: { type: 'layer', layer: 'surface' } },
              ],
            },
          ],
        },
        {
          worldTimeMinutes: 22 * 60,
          layer: 'underground',
          tags: ['cursed'],
          attrs: { sanity: 30 },
        },
      ),
    ).toBe(true);

    // 淘汰脆弱子串误杀：ASCII 词边界 + 复合词白名单 + 否定语境 + 区分大小写 + 空串
    expect(matchKeywordSafely('', 'kill')).toBe(false);
    expect(matchKeywordSafely('I upgrade my skill tree', 'kill')).toBe(false);
    expect(matchKeywordSafely('He is killing time', 'kill')).toBe(false);
    expect(matchKeywordSafely('I kill the slime', 'kill')).toBe(true);
    expect(matchKeywordSafely('I KILL the slime', 'kill', { caseSensitive: true })).toBe(false);
    expect(matchKeywordSafely('Do not kill the guard', 'kill')).toBe(false);
    expect(matchKeywordSafely('赶紧踩刹车停下来', '杀', { excludeTerms: ['刹车'] })).toBe(false);
    expect(matchKeywordSafely('踩刹车后拔剑杀敌', '杀', { excludeTerms: ['刹车'] })).toBe(true);
    expect(matchKeywordSafely('千万不要杀无辜者', '杀')).toBe(false);
    expect(matchKeywordSafely('拔剑杀向敌阵', '杀', { excludeTerms: ['刹车'] })).toBe(true);

    const locations: LocationNode[] = [
      { id: 'market', name: '集市', layer: 'surface', danger: 1, neighborIds: ['forest', 'vault'] },
      { id: 'forest', name: '森林', layer: 'surface', danger: 3, neighborIds: ['market', 'dark'] },
      {
        id: 'dark',
        name: '暗影森林',
        layer: 'surface',
        danger: 8,
        neighborIds: ['forest'],
      },
      {
        id: 'vault',
        name: '禁库',
        layer: 'underground',
        danger: 5,
        neighborIds: ['market'],
        entryBlocked: true,
        entryBlockedReason: '禁库已封印，禁止进入',
        entryAllowCondition: { type: 'tag', tag: 'has_key' },
      },
    ];

    // 修复移动提取误杀："看上去"/"过去"/"绝不去森林" 均不触发移动，支持合法单字"去"与否定后再肯定
    expect(extractMoveTargetFromText('  ', locations, 'market')).toBeNull();
    expect(
      extractMoveTargetFromText('他看上去很疲惫，过去的事别提了', locations, 'market'),
    ).toBeNull();
    expect(extractMoveTargetFromText('我绝不前往森林', locations, 'market')).toBeNull();
    expect(extractMoveTargetFromText('我不去森林', locations, 'market')).toBeNull();
    expect(extractMoveTargetFromText('现在去森林', locations, 'market')?.id).toBe('forest');
    expect(extractMoveTargetFromText('先不要前往森林，改道前往禁库', locations, 'market')?.id).toBe(
      'vault',
    );
    // "从集市前往暗影森林" 正确跳过出发地"集市"并优先匹配长地名"暗影森林"而非"森林"
    expect(extractMoveTargetFromText('从集市前往暗影森林', locations, 'market')?.id).toBe('dark');

    // BLOCK 硬规则必须受 condition 约束（仅夜晚生效的宵禁规则在白天绝不误拦）
    const rules: WorldHardRule[] = [
      {
        id: 'curfew-night',
        name: '夜间宵禁',
        effect: 'block',
        priority: 10,
        condition: { type: 'time', period: 'night' },
        actionTags: ['move'],
        message: '夜晚宵禁期间禁止外出移动',
      },
      {
        id: 'royal-pass',
        name: '王室通行证',
        effect: 'allow',
        priority: 20,
        condition: { type: 'tag', tag: 'royal_pass' },
        actionTags: ['move'],
        message: '王室通行证豁免宵禁',
      },
      {
        id: 'no-kill-in-market',
        name: '集市禁武',
        effect: 'block',
        priority: 15,
        condition: { type: 'location', locationId: 'market' },
        keywords: ['杀'],
        excludeTerms: ['刹车'],
        message: '集市安全区内禁止行凶',
      },
    ];

    // 纯文本移动与文本关键词规则裁决
    expect(
      arbitrateAction('我要前往森林', {
        currentLocationId: 'market',
        locations,
        rules,
        worldTimeMinutes: 10 * 60,
      }),
    ).toMatchObject({ allowed: true, kind: 'MOVE', targetLocationId: 'forest' });
    expect(
      arbitrateAction('在集市拔剑杀敌', {
        currentLocationId: 'market',
        locations,
        rules,
        worldTimeMinutes: 10 * 60,
      }),
    ).toMatchObject({ allowed: false, kind: 'BLOCKED_RULE', matchedRuleId: 'no-kill-in-market' });
    expect(
      arbitrateAction('在集市赶紧踩刹车，绝不杀人', {
        currentLocationId: 'market',
        locations,
        rules,
        worldTimeMinutes: 10 * 60,
      }),
    ).toMatchObject({ allowed: true, kind: 'ACT' });

    // 白天前往相邻森林：允许
    const dayMove = arbitrateAction(
      { type: 'move', targetLocationId: 'forest' },
      { currentLocationId: 'market', locations, rules, worldTimeMinutes: 10 * 60 },
    );
    expect(dayMove.allowed).toBe(true);
    expect(dayMove.kind).toBe('MOVE');

    // 夜晚前往森林：被宵禁 BLOCK
    const nightMove = arbitrateAction(
      { type: 'move', targetLocationId: 'forest' },
      { currentLocationId: 'market', locations, rules, worldTimeMinutes: 22 * 60 },
    );
    expect(nightMove.allowed).toBe(false);
    expect(nightMove.kind).toBe('BLOCKED_RULE');
    expect(nightMove.matchedRuleId).toBe('curfew-night');

    // 夜晚持王室通行证：高优先级 allow 覆盖低优先级 block
    const vipMove = arbitrateAction(
      { type: 'move', targetLocationId: 'forest' },
      {
        currentLocationId: 'market',
        locations,
        rules,
        worldTimeMinutes: 22 * 60,
        tags: ['royal_pass'],
      },
    );
    expect(vipMove.allowed).toBe(true);

    // 统一移动闸门：不存在地点、不相邻地点、无钥匙进入禁库一律拦截，同地与有钥匙放行
    expect(arbitrateMove('unknown', { currentLocationId: 'market', locations })).toMatchObject({
      allowed: false,
      kind: 'BLOCKED_MOVE',
    });
    expect(arbitrateMove('dark', { currentLocationId: 'market', locations })).toMatchObject({
      allowed: false,
      kind: 'BLOCKED_MOVE',
    });
    expect(arbitrateMove('market', { currentLocationId: 'market', locations })).toMatchObject({
      allowed: true,
      kind: 'MOVE',
    });

    const blockedVault = arbitrateMove('vault', {
      currentLocationId: 'market',
      locations,
    });
    expect(blockedVault.allowed).toBe(false);
    expect(blockedVault.kind).toBe('BLOCKED_MOVE');

    const allowedVault = arbitrateMove('vault', {
      currentLocationId: 'market',
      locations,
      tags: ['has_key'],
    });
    expect(allowedVault.allowed).toBe(true);
  });
});

describe('3.5 RulePack 端到端确定性组合求值回归', () => {
  it('脱离 UI 与网络独立完成 种族覆写 + 衰减 + 周期 + 冲突裁决 + 装备 + 公式 全链路结算', () => {
    const pack = RulePackSchema.parse({
      id: 'pack-fantasy',
      name: '奇幻跑团规则包',
      attributes: BASE_ATTRS,
      races: [
        {
          raceId: 'dragonborn',
          name: '龙裔',
          attrOverrides: { hp: { max: 150, initial: 120 } },
        },
      ],
      cycles: [
        {
          id: 'day_night',
          name: '昼夜循环',
          phases: ['白昼', '黑夜'],
          durations: [2, 2],
          offset: 0,
          unit: 'turn',
        },
      ],
      equipments: [
        {
          id: 'scale-mail',
          name: '龙鳞甲',
          slot: 'armor',
          modifiers: [
            { attrKey: 'hp', value: 10, unit: 'PERCENT' },
            { attrKey: 'hp', value: 5, unit: 'FLAT' },
          ],
        },
      ],
      formulas: [
        {
          key: 'combat_power',
          expression: 'clamp(round(hp * 1.2 + stamina * 0.5), 0, 500)',
          description: '综合战力',
        },
      ],
      conflictOrder: ['manual', 'hard_rule', 'ai_proposal'],
      createdAt: NOW,
      updatedAt: NOW,
    });

    const turn3 = evaluateRuleTurn(pack, {
      turn: 3,
      raceId: 'dragonborn',
      currentValues: { hp: 100, stamina: 54, sanity: 50 },
      equippedItems: [{ equipment: pack.equipments[0]! }],
      proposals: [
        // AI 试图篡改自动衰减字段 stamina -> 必须被锁定拦截
        {
          id: 'ai-cheat-stamina',
          targetKey: 'stamina',
          value: 100,
          source: 'ai_proposal',
          aiConfidence: 1.0,
          reason: 'AI 幻想体力瞬间回满',
        },
        // 硬规则扣除 10 HP，同时 AI 提议扣除 80 HP -> 硬规则胜出
        {
          id: 'rule-hit',
          targetKey: 'hp',
          value: 90,
          source: 'hard_rule',
          reason: '陷阱造成 10 点确定性伤害',
        },
        {
          id: 'ai-hit',
          targetKey: 'hp',
          value: 20,
          source: 'ai_proposal',
          aiConfidence: 0.98,
          reason: 'AI 夸大伤势',
        },
      ],
    });

    // 基础落盘真源：hp=90（硬规则胜出，不受装备加成污染），stamina=49（衰减-5 且触发疲惫，AI 篡改被拒）
    expect(turn3.baseValues.hp).toBe(90);
    expect(turn3.baseValues.stamina).toBe(49);
    expect(turn3.decayChanges[0]?.thresholdCrossed).toBe(true);
    expect(turn3.conflictResolution.rejected).toHaveLength(2);

    // 周期第 3 回合正确进入黑夜（不卡死在第 0 期）
    expect(turn3.cycles[0]).toMatchObject({
      phaseIndex: 1,
      phaseName: '黑夜',
      remainingInPhase: 2,
    });

    // 只读有效值：hp = 90 * 1.1 + 5 = 104（小于龙裔上限 150），combat_power = round(104*1.2 + 49*0.5) = round(149.3) = 149
    expect(turn3.effectiveValues.hp).toBe(104);
    expect(turn3.effectiveValues.combat_power).toBe(149);

    // 状态栏只读快照可供沙箱卡片直接消费
    const snapshot = buildRuleStatusSnapshot(turn3);
    expect(snapshot.hp).toBe(104);
    expect(snapshot.combat_power).toBe(149);
    expect(snapshot['cycle.day_night.phase']).toBe('黑夜');
    expect(snapshot['cycle.day_night.remaining']).toBe(2);

    // 验证无种族回退初始值、extraLockedKeys 锁定非衰减字段及公式改写已定义属性后仍受 Schema 钳制
    const packWithClampFormula = RulePackSchema.parse({
      ...pack,
      formulas: [{ key: 'hp_boost', targetKey: 'hp', expression: 'hp * 5' }],
    });
    const turn1 = evaluateRuleTurn(packWithClampFormula, {
      turn: 1,
      currentValues: {},
      extraLockedKeys: ['hp'],
      proposals: [
        {
          id: 'ai-hp-blocked',
          targetKey: 'hp',
          value: 1,
          source: 'ai_proposal',
          aiConfidence: 1,
          reason: 'AI 试图改写额外锁定字段',
        },
      ],
    });
    expect(turn1.baseValues.hp).toBe(80);
    expect(turn1.effectiveValues.hp).toBe(100);
    expect(turn1.conflictResolution.rejected[0]?.code).toBe('LOCKED_BY_RULE');
  });
});
