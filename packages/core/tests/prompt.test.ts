import { describe, expect, it } from 'vitest';
import {
  applyRegexPipeline,
  buildQuickChatPrompt,
  createBuiltinChineseRpPreset,
  exportPresetBundle,
  expandMacros,
  importPresetBundle,
  reorderPresetModules,
  scanWorldbooks,
  togglePresetModule,
} from '../src/prompt/index.js';
import type {
  Character,
  Persona,
  RegexRule,
  Worldbook,
  WorldbookEntry,
} from '../src/types/index.js';

const NOW = 1_700_000_000_000;

const samplePersona: Persona = {
  id: 'persona_1',
  name: '阿青',
  description: '随身携带旧怀表的旅人。',
  avatarBlobId: null,
  perspective: 'second',
  isDefault: true,
  createdAt: NOW,
  updatedAt: NOW,
};

const sampleCharacter: Character = {
  id: 'char_1',
  name: '沈墨',
  description: '旧书店老板，记忆力惊人，认识 {{user}} 多年。',
  personality: '温和克制',
  scenario: '深秋微雨的旧书店柜台前。',
  firstMessage: '“好久不见。”',
  alternateGreetings: [],
  exampleDialogue: '',
  systemPrompt: '注意保持古旧书店的安静氛围。',
  postHistoryInstructions: '【硬约束】结尾禁止代替 {{user}} 行动。',
  creatorNotes: '',
  tags: ['现代'],
  avatarBlobId: null,
  raceId: null,
  initialRuleState: {},
  extensions: {},
  createdAt: NOW,
  updatedAt: NOW,
};

function makeWb(overrides: Partial<Worldbook> = {}): Worldbook {
  return {
    id: 'wb_global',
    name: '全局世界书',
    description: '',
    scope: 'global',
    boundTargetId: null,
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<WorldbookEntry> = {}): WorldbookEntry {
  return {
    id: 'entry_1',
    worldbookId: 'wb_global',
    title: '默认词条',
    keys: ['怀表'],
    secondaryKeys: [],
    useRegex: false,
    caseSensitive: false,
    constant: false,
    selective: false,
    content: '这枚怀表刻着 1998 年的编号。',
    position: 'after_char',
    depth: 4,
    order: 100,
    probability: 100,
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('模板宏替换与原创模块化预设', () => {
  it('应一次性展开宏且防止用户名包含宏字样导致的二次注入', () => {
    const out = expandMacros('你好 {{user}}，我是 {{char}}。(<USER>/<BOT>) {{perspective}}', {
      userName: '{{char}}本人',
      charName: '沈墨',
      perspective: 'first',
    });
    expect(out).toContain('你好 {{char}}本人，我是 沈墨。({{char}}本人/沈墨)');
    expect(out).toContain('第一人称“我”');
  });

  it('内置原创预设应支持开关、重排与导入导出无损往返', () => {
    const builtin = createBuiltinChineseRpPreset(NOW);
    expect(builtin.preset.isBuiltin).toBe(true);
    expect(builtin.modules.some((m) => m.identifier === 'anti_godmoding' && m.pinned)).toBe(true);

    const toggled = togglePresetModule(builtin.modules, 'mod_builtin_style', false);
    expect(toggled.find((m) => m.id === 'mod_builtin_style')?.enabled).toBe(false);

    const reordered = reorderPresetModules(toggled, ['mod_builtin_persona', 'mod_builtin_char']);
    expect(reordered[0]?.id).toBe('mod_builtin_persona');
    expect(reordered[1]?.id).toBe('mod_builtin_char');

    let seq = 0;
    const exported = exportPresetBundle(builtin.preset, reordered);
    const imported = importPresetBundle(JSON.stringify(exported), {
      now: NOW + 100,
      idGenerator: () => `pre_${++seq}`,
    });
    expect(imported.preset.isBuiltin).toBe(false);
    expect(imported.preset.id).toBe('pre_1');
    expect(imported.modules).toHaveLength(builtin.modules.length);
    expect(imported.modules.every((m) => m.presetId === imported.preset.id)).toBe(true);
  });
});

describe('世界书扫描引擎', () => {
  it('应正确处理常驻、主副关键词 AND_ANY、正则关键词、扫描深度与作用域隔离', () => {
    const worldbooks: Worldbook[] = [
      makeWb({ id: 'wb_global', scope: 'global' }),
      makeWb({ id: 'wb_char_other', scope: 'character', boundTargetId: 'char_other' }),
      makeWb({ id: 'wb_session', scope: 'session', boundTargetId: 'sess_1' }),
    ];

    const entries: WorldbookEntry[] = [
      makeEntry({
        id: 'e_const',
        title: '常驻规则',
        constant: true,
        keys: [],
        content: '全城禁飞。',
        position: 'before_system',
        order: 10,
      }),
      makeEntry({
        id: 'e_selective_miss',
        title: '未命中副关键词',
        keys: ['怀表'],
        secondaryKeys: ['地下室'],
        selective: true,
        content: '不应触发',
      }),
      makeEntry({
        id: 'e_selective_hit',
        title: '主副同时命中',
        keys: ['怀表'],
        secondaryKeys: ['旧书店'],
        selective: true,
        content: '怀表与旧书店存在隐秘关联。',
        order: 20,
      }),
      makeEntry({
        id: 'e_regex_hit',
        title: '正则命中',
        keys: ['钟声\\d+下'],
        useRegex: true,
        content: '三声钟响代表午夜降临。',
        order: 30,
      }),
      makeEntry({
        id: 'e_regex_bad',
        title: '非法正则',
        keys: ['[未闭合'],
        useRegex: true,
        content: '不应崩',
      }),
      makeEntry({
        id: 'e_out_of_depth',
        title: '超出扫描深度',
        keys: ['很久以前的秘密'],
        content: '超出窗口不应触发',
      }),
      makeEntry({
        id: 'e_other_char',
        worldbookId: 'wb_char_other',
        title: '其他角色专属',
        constant: true,
        content: '不应泄露',
      }),
      makeEntry({
        id: 'e_session_hit',
        worldbookId: 'wb_session',
        title: '会话绑定词条',
        keys: ['钟声'],
        content: '本次会话专属线索。',
        position: 'at_depth',
        depth: 1,
        order: 40,
      }),
    ];

    const result = scanWorldbooks({
      worldbooks,
      entries,
      recentTexts: [
        '很久以前的秘密早已尘封。',
        '今天路过旧书店。',
        '我掏出怀表，外面响起钟声3下。',
      ],
      activeCharacterIds: ['char_1'],
      sessionId: 'sess_1',
      scanDepth: 2,
    });

    const hitIds = result.hits.map((h) => h.entryId);
    expect(hitIds).toEqual(['e_const', 'e_selective_hit', 'e_regex_hit', 'e_session_hit']);
    expect(result.byPosition.before_system).toHaveLength(1);
    expect(result.byPosition.at_depth).toHaveLength(1);
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(1);
  });

  it('应严格按 probability 与注入 RNG 判定触发概率，并按 order 稳定排序', () => {
    const wb = [makeWb()];
    const entries: WorldbookEntry[] = [
      makeEntry({ id: 'p0', order: 1, constant: true, probability: 0, content: 'never' }),
      makeEntry({ id: 'p50', order: 2, constant: true, probability: 50, content: 'half' }),
      makeEntry({ id: 'p100', order: 3, constant: true, probability: 100, content: 'always' }),
    ];

    const lowRoll = scanWorldbooks({ worldbooks: wb, entries, recentTexts: [], rng: () => 0.2 });
    expect(lowRoll.hits.map((h) => h.entryId)).toEqual(['p50', 'p100']);

    const highRoll = scanWorldbooks({ worldbooks: wb, entries, recentTexts: [], rng: () => 0.7 });
    expect(highRoll.hits.map((h) => h.entryId)).toEqual(['p100']);
  });
});

describe('三阶段正则管道', () => {
  const rules: RegexRule[] = [
    {
      id: 'rx_in',
      name: '规范全角感叹号',
      pattern: '！+',
      replacement: '!',
      flags: 'g',
      stage: 'input',
      scope: 'global',
      boundTargetId: null,
      order: 10,
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'rx_out',
      name: '去除输出多余前缀',
      pattern: '^\\[系统\\]\\s*',
      replacement: '',
      flags: 'g',
      stage: 'output',
      scope: 'character',
      boundTargetId: 'char_1',
      order: 10,
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'rx_disp',
      name: '隐藏思考标签',
      pattern: '<think>[\\s\\S]*?<\\/think>',
      replacement: '',
      flags: 'g',
      stage: 'display',
      scope: 'global',
      boundTargetId: null,
      order: 10,
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'rx_broken',
      name: '损坏规则',
      pattern: '([a-z',
      replacement: '',
      flags: 'g',
      stage: 'display',
      scope: 'global',
      boundTargetId: null,
      order: 20,
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];

  it('应按阶段与作用域隔离执行，非法正则安全跳过并记录诊断', () => {
    const inRes = applyRegexPipeline('你好！！', rules, {
      stage: 'input',
      activeCharacterIds: ['char_1'],
    });
    expect(inRes.text).toBe('你好!');
    expect(inRes.appliedRuleIds).toEqual(['rx_in']);

    // 其他角色不触发 char_1 绑定的 output 正则
    const outOther = applyRegexPipeline('[系统] 测试回复', rules, {
      stage: 'output',
      activeCharacterIds: ['char_other'],
    });
    expect(outOther.text).toBe('[系统] 测试回复');
    expect(outOther.appliedRuleIds).toEqual([]);

    const outChar1 = applyRegexPipeline('[系统] 测试回复', rules, {
      stage: 'output',
      activeCharacterIds: ['char_1'],
    });
    expect(outChar1.text).toBe('测试回复');
    expect(outChar1.appliedRuleIds).toEqual(['rx_out']);

    const dispRes = applyRegexPipeline('<think>草稿</think>正文内容', rules, {
      stage: 'display',
    });
    expect(dispRes.text).toBe('正文内容');
    expect(dispRes.appliedRuleIds).toEqual(['rx_disp']);
    expect(dispRes.diagnostics).toHaveLength(1);
  });
});

describe('轻聊端到端提示词装配 buildQuickChatPrompt', () => {
  it('应串联输入正则、世界书位置/深度注入与内置预设，并在预算裁剪下保留 pinned 约束', () => {
    const wb = [makeWb()];
    const entries: WorldbookEntry[] = [
      makeEntry({
        id: 'wb_before',
        title: '角色前设定',
        keys: ['怀表'],
        content: '【世界书-角色前】怀表属于旧时代钟表匠。',
        position: 'before_char',
        order: 10,
      }),
      makeEntry({
        id: 'wb_depth1',
        title: '深度1提醒',
        keys: ['怀表'],
        content: '【世界书-深度1】雨势正在变大。',
        position: 'at_depth',
        depth: 1,
        order: 20,
      }),
      makeEntry({
        id: 'wb_depth0',
        title: '深度0提醒',
        keys: ['怀表'],
        content: '【世界书-深度0】灯光闪烁了一下。',
        position: 'at_depth',
        depth: 0,
        order: 30,
      }),
    ];

    const inputRegex: RegexRule[] = [
      {
        id: 'rx_trim_tag',
        name: '展开缩写',
        pattern: '#wb',
        replacement: '怀表',
        flags: 'g',
        stage: 'input',
        scope: 'global',
        boundTargetId: null,
        order: 1,
        enabled: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];

    const built = buildQuickChatPrompt({
      character: sampleCharacter,
      persona: samplePersona,
      worldbooks: wb,
      worldbookEntries: entries,
      regexRules: inputRegex,
      memories: ['两人三年前曾在车站道别。'],
      history: [
        { role: 'assistant', content: '“好久不见。”' },
        { role: 'user', content: '你这里还是老样子。' },
      ],
      userInput: '我把 #wb 放在柜台上。',
      sessionId: 'sess_1',
    });

    // 输入正则生效并反向促发世界书命中
    expect(built.processedUserInput).toBe('我把 怀表 放在柜台上。');
    expect(built.appliedInputRegexIds).toEqual(['rx_trim_tag']);
    expect(built.worldbookHits.map((h) => h.entryId)).toEqual([
      'wb_before',
      'wb_depth1',
      'wb_depth0',
    ]);

    const contents = built.messages.map((m) => m.content);
    const idxWbBefore = contents.findIndex((c) => c.includes('【世界书-角色前】'));
    const idxChar = contents.findIndex((c) => c.includes('【角色名】沈墨'));
    const idxDepth1 = contents.findIndex((c) => c.includes('【世界书-深度1】'));
    const idxLastUser = contents.findIndex((c) => c === '我把 怀表 放在柜台上。');
    const idxDepth0 = contents.findIndex((c) => c.includes('【世界书-深度0】'));
    const idxPostInstr = contents.findIndex((c) => c.includes('结尾禁止代替 阿青 行动'));

    expect(idxWbBefore).toBeGreaterThan(-1);
    expect(idxWbBefore).toBeLessThan(idxChar);
    // depth=1 精准插入在最新用户消息之前
    expect(idxDepth1).toBe(idxLastUser - 1);
    // depth=0 与角色楼层后指令位于最新用户消息之后
    expect(idxDepth0).toBeGreaterThan(idxLastUser);
    expect(idxPostInstr).toBeGreaterThan(idxDepth0);

    // 极限预算裁剪下，pinned 块（防代演、楼层后锚点、角色 postHistoryInstructions）绝不被丢弃
    const tight = buildQuickChatPrompt({
      character: sampleCharacter,
      persona: samplePersona,
      worldbooks: wb,
      worldbookEntries: entries,
      regexRules: inputRegex,
      history: [
        { role: 'assistant', content: '很长的早期历史内容'.repeat(40) },
        { role: 'user', content: '第二段较长历史'.repeat(40) },
      ],
      userInput: '我把 #wb 放在柜台上。',
      maxContextTokens: 180,
    });

    const tightText = tight.messages.map((m) => m.content).join('\n');
    expect(tightText).toContain('【交互边界】');
    expect(tightText).toContain('结尾禁止代替 阿青 行动');
    expect(tight.droppedHistoryCount).toBeGreaterThan(0);
  });
});
