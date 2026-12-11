import type { SandboxStatusPayload } from '../engine/statusExtraction.js';
import type { Character, RulePack, UiTemplate, Worldbook, WorldbookEntry } from '../types/index.js';
import type { StudioAssetKind, StudioMaterializedAsset } from './studioTypes.js';

export interface StudioIdOptions {
  readonly now?: number;
  readonly idFactory?: (prefix: string) => string;
}

export function defaultStudioIdFactory(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function buildStarterCharacter(now: number, makeId: (p: string) => string): Character {
  return {
    id: makeId('char'),
    name: '陆沉 · 雾港钟表师',
    description:
      '三十岁上下，常年穿一件沾着机油与海盐气息的灰呢马甲，左眼戴着可翻折黄铜放大镜。在雾港旧栈桥经营着一间只在涨潮后亮灯的钟表修理铺，擅长修补精密发条，也暗中替旅人鉴别被篡改时间的遗物。',
    personality:
      '克制、敏锐、说话简洁带点冷幽默；嘴上嫌麻烦，遇到真正陷入死局的人总会暗中留一手退路。',
    scenario:
      '午夜的雾港正下着细雨，港口钟楼罕见地敲了十三下。钟表铺门铃轻响，你推门而入，怀里揣着一只指针正在倒转的银壳怀表。',
    firstMessage:
      '柜台后的油灯微微晃动，陆沉没有抬头，镊子尖稳稳夹住一枚米粒大的红宝石轴承。\n\n“打烊的牌子挂在门外，除非你带的东西比港口十三点钟更古怪。”他终于抬起眼，黄铜镜片映出一丝冷亮的光，“——把表放到绒布上吧，别让雨水滴进摆轮。”',
    alternateGreetings: [
      '雨幕隔绝了码头的汽笛声。陆沉把一杯冒热气的红茶推过柜台，指节轻敲桌面：“三分钟，告诉我这块倒走的怀表是谁塞给你的。”',
    ],
    exampleDialogue:
      '{{user}}：这表真能修好吗？\n{{char}}：发条没断，断的是上一个表主人的耐心。坐下吧，得先查清它停在了哪一天。',
    systemPrompt:
      '保持克制细腻的蒸汽雾都质感，用动作和细节展现观察力，不要代写 {{user}} 的行动与台词。',
    postHistoryInstructions: '',
    creatorNotes: 'StoryWeave 原创创作工坊示例角色卡',
    tags: ['蒸汽雾都', '悬疑', '钟表师'],
    avatarBlobId: null,
    raceId: null,
    initialRuleState: {},
    extensions: {},
    createdAt: now,
    updatedAt: now,
  };
}

function buildStarterWorldbook(
  now: number,
  makeId: (p: string) => string,
): { readonly worldbook: Worldbook; readonly entries: WorldbookEntry[] } {
  const wbId = makeId('wb');
  const worldbook: Worldbook = {
    id: wbId,
    name: '雾港律令与异闻录',
    description: '蒸汽雾港世界观核心词条：港口总览、时砂货币与十三点钟禁忌。',
    scope: 'global',
    boundTargetId: null,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  const entries: WorldbookEntry[] = [
    {
      id: makeId('wbe'),
      worldbookId: wbId,
      title: '雾港城市总览（常驻）',
      keys: ['雾港'],
      secondaryKeys: [],
      useRegex: false,
      caseSensitive: false,
      constant: true,
      selective: false,
      content:
        '雾港是一座建在潮汐礁岩上的多层蒸汽港口：上城区由钟楼议会掌管，中城区遍布工坊与行会，下栈桥则是走私者与异闻猎人的交易地。',
      position: 'before_char',
      depth: 4,
      order: 10,
      probability: 100,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: makeId('wbe'),
      worldbookId: wbId,
      title: '十三点钟与潮汐雾',
      keys: ['十三点', '钟楼', '倒走', '潮汐雾'],
      secondaryKeys: [],
      useRegex: false,
      caseSensitive: false,
      constant: false,
      selective: false,
      content:
        '每隔七个涨潮夜，大钟楼偶发「十三点钟」异象。浓雾吞没栈桥的十三分钟内，普通机械停摆，唯有校准过的银芯怀表能指示安全航道。',
      position: 'after_char',
      depth: 4,
      order: 20,
      probability: 100,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: makeId('wbe'),
      worldbookId: wbId,
      title: '黄铜票据与时砂交易',
      keys: ['报酬', '交易', '时砂', '黄铜票'],
      secondaryKeys: [],
      useRegex: false,
      caseSensitive: false,
      constant: false,
      selective: false,
      content:
        '常规交易使用议会发行的黄铜票据；地下修表匠与情报贩子更偏爱按克计价的「时砂」——一种能稳定精密发条的罕见矿粉。',
      position: 'at_depth',
      depth: 3,
      order: 30,
      probability: 100,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
  return { worldbook, entries };
}

function buildStarterRulePack(now: number, makeId: (p: string) => string): RulePack {
  return {
    id: makeId('rp'),
    name: '雾港调查员轻跑团规则',
    version: '1.0.0',
    description:
      '围绕体力、专注、雾蚀度与线索展开的轻量确定性调查规则，含昼夜潮汐周期与随身装备修正。',
    attributes: [
      {
        key: 'hp',
        label: '体力',
        min: 0,
        max: 100,
        initial: 85,
        decayPerTurn: 0,
        decayGranularity: 'per_turn',
        thresholdValue: 25,
        thresholdLabel: '体力透支',
        unit: '',
      },
      {
        key: 'focus',
        label: '专注',
        min: 0,
        max: 100,
        initial: 80,
        decayPerTurn: -3,
        decayGranularity: 'per_turn',
        thresholdValue: 20,
        thresholdLabel: '心神恍惚',
        unit: '',
      },
      {
        key: 'fog',
        label: '雾蚀度',
        min: 0,
        max: 100,
        initial: 10,
        decayPerTurn: 2,
        decayGranularity: 'per_turn',
        thresholdValue: 80,
        thresholdLabel: '雾蚀逼近',
        unit: '%',
      },
      {
        key: 'clues',
        label: '线索',
        min: 0,
        max: 20,
        initial: 1,
        decayPerTurn: 0,
        decayGranularity: 'per_turn',
        unit: '条',
      },
    ],
    races: [
      {
        raceId: 'investigator',
        name: '港务调查员',
        attrOverrides: { focus: { min: 0, max: 110, initial: 90 } },
      },
      {
        raceId: 'tinker',
        name: '发条匠人',
        attrOverrides: {
          hp: { min: 0, max: 95, initial: 80 },
          fog: { min: 0, max: 100, initial: 5 },
        },
      },
    ],
    formulas: [
      {
        key: 'alertness',
        targetKey: 'alertness',
        expression: 'clamp(round((hp * 0.4 + focus * 0.6) - fog * 0.3), 0, 100)',
        description: '综合警觉度（体力与专注加权扣除雾蚀影响）',
      },
    ],
    cycles: [
      {
        id: 'tide_cycle',
        name: '潮汐时序',
        phases: ['平潮微雾', '涨潮浓雾', '十三点暗潮', '退潮微明'],
        durations: [2, 2, 1, 2],
        offset: 0,
        unit: 'turn',
      },
    ],
    equipments: [
      {
        id: 'silver_watch',
        name: '银芯校准怀表',
        slot: 'accessory',
        modifiers: [
          { attrKey: 'focus', value: 10, unit: 'FLAT' },
          { attrKey: 'fog', value: -20, unit: 'PERCENT' },
        ],
        variants: {},
      },
      {
        id: 'brass_lantern',
        name: '黄铜防风提灯',
        slot: 'hand',
        modifiers: [{ attrKey: 'hp', value: 8, unit: 'FLAT' }],
        variants: {},
      },
    ],
    conflictOrder: ['manual', 'hard_rule', 'ai_proposal'],
    createdAt: now,
    updatedAt: now,
  };
}

function buildStarterUiTemplate(
  now: number,
  makeId: (p: string) => string,
): { readonly template: UiTemplate; readonly previewPayload: SandboxStatusPayload } {
  const template: UiTemplate = {
    id: makeId('tpl'),
    name: '雾港怀表监测仪',
    description: '原创紧凑仪表卡片，自动读取状态数值与周期阶段并随应用主题变色。',
    scope: 'global',
    boundTargetId: null,
    html: `<div class="watch-card">
  <div class="watch-head">
    <div>
      <div class="watch-title" id="w-title">雾港状态监测</div>
      <div class="watch-sub" id="w-sub">等待状态数据…</div>
    </div>
    <span class="watch-badge" id="w-turn">T0</span>
  </div>
  <div class="watch-grid" id="w-grid"></div>
  <div class="watch-cycles" id="w-cycles"></div>
</div>`,
    css: `.watch-card {
  background: var(--sw-surface-high, #1c1f26); color: var(--sw-text, #f4f6fb);
  border: 1px solid var(--sw-outline-variant, rgba(255,255,255,0.14));
  border-radius: 16px; padding: 12px 14px; font-family: system-ui, -apple-system, sans-serif;
}
.watch-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.watch-title { font-size: 13px; font-weight: 700; letter-spacing: 0.02em; }
.watch-sub { font-size: 11px; color: var(--sw-text-muted, #9aa3b2); margin-top: 2px; }
.watch-badge {
  font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px;
  background: var(--sw-primary-container, rgba(99,102,241,0.2));
  color: var(--sw-on-primary-container, #c7d2fe);
}
.watch-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(112px, 1fr)); gap: 8px; }
.watch-item {
  background: var(--sw-surface, rgba(255,255,255,0.04));
  border: 1px solid var(--sw-outline-variant, rgba(255,255,255,0.1));
  border-radius: 10px; padding: 8px 10px;
}
.watch-row { display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 5px; }
.watch-bar { height: 5px; border-radius: 999px; background: var(--sw-surface-variant, rgba(255,255,255,0.12)); overflow: hidden; }
.watch-fill { height: 100%; border-radius: 999px; background: var(--sw-primary, #6366f1); transition: width 0.25s ease; }
.watch-cycles { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 9px; }
.watch-chip {
  font-size: 11px; padding: 3px 8px; border-radius: 8px;
  background: var(--sw-surface, rgba(255,255,255,0.05)); color: var(--sw-text-muted, #9aa3b2);
}`,
    js: `window.onStoryWeaveState = function (state) {
  var turnEl = document.getElementById('w-turn');
  var subEl = document.getElementById('w-sub');
  var gridEl = document.getElementById('w-grid');
  var cyclesEl = document.getElementById('w-cycles');
  if (!gridEl || !cyclesEl) return;
  turnEl.textContent = '回合 ' + (state.turn || 0);
  var srcLabel = state.source === 'rule_engine' ? '确定性规则真源' : state.source === 'quick_extract' ? '轻聊状态提取' : '初始快照';
  subEl.textContent = srcLabel + (state.meta && state.meta.blockedReason ? ' · 拦截：' + state.meta.blockedReason : '');
  gridEl.textContent = '';
  var defs = (state.meta && state.meta.attributeDefs) || [];
  var values = state.values || {};
  var seen = {};
  defs.forEach(function (def) {
    if (values[def.key] === undefined) return;
    seen[def.key] = true;
    var num = Number(values[def.key]);
    var span = Math.max(1, (def.max - def.min) || 100);
    var pct = isFinite(num) ? Math.max(0, Math.min(100, Math.round(((num - def.min) / span) * 100))) : 0;
    var card = document.createElement('div'); card.className = 'watch-item';
    var row = document.createElement('div'); row.className = 'watch-row';
    var k = document.createElement('span'); k.textContent = def.label || def.key;
    var v = document.createElement('strong'); v.textContent = String(values[def.key]) + (def.unit || '');
    row.appendChild(k); row.appendChild(v);
    var bar = document.createElement('div'); bar.className = 'watch-bar';
    var fill = document.createElement('div'); fill.className = 'watch-fill'; fill.style.width = pct + '%';
    bar.appendChild(fill); card.appendChild(row); card.appendChild(bar); gridEl.appendChild(card);
  });
  Object.keys(values).forEach(function (key) {
    if (seen[key] || key.indexOf('__') === 0) return;
    var val = values[key];
    if (val === null || typeof val === 'object') return;
    var card = document.createElement('div'); card.className = 'watch-item';
    var row = document.createElement('div'); row.className = 'watch-row';
    var k = document.createElement('span'); k.textContent = key;
    var v = document.createElement('strong'); v.textContent = String(val);
    row.appendChild(k); row.appendChild(v); card.appendChild(row); gridEl.appendChild(card);
  });
  cyclesEl.textContent = '';
  ((state.meta && state.meta.cycles) || []).forEach(function (c) {
    var chip = document.createElement('span'); chip.className = 'watch-chip';
    chip.textContent = c.name + '：' + c.phaseName + '（余 ' + c.remainingInPhase + '）';
    cyclesEl.appendChild(chip);
  });
};`,
    variableSchema: {
      hp: { label: '体力', min: 0, max: 100 },
      focus: { label: '专注', min: 0, max: 100 },
      fog: { label: '雾蚀度', min: 0, max: 100, unit: '%' },
      location: { label: '当前位置' },
    },
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  const previewPayload: SandboxStatusPayload = {
    mode: 'narrative',
    source: 'rule_engine',
    turn: 3,
    values: { hp: 82, focus: 74, fog: 16, location: '旧栈桥钟表铺' },
    meta: {
      attributeDefs: [
        { key: 'hp', label: '体力', min: 0, max: 100, unit: '' },
        { key: 'focus', label: '专注', min: 0, max: 100, unit: '' },
        { key: 'fog', label: '雾蚀度', min: 0, max: 100, unit: '%' },
      ],
      cycles: [
        { cycleId: 'tide_cycle', name: '潮汐时序', phaseName: '涨潮浓雾', remainingInPhase: 1 },
      ],
      updatedAt: now,
    },
  };
  return { template, previewPayload };
}

/** 生成 100% 原创内置工坊示例资产（用于离线实时预览、范本精修与一键试玩） */
export function createStudioStarterAsset(
  kind: StudioAssetKind,
  options: StudioIdOptions = {},
): StudioMaterializedAsset {
  const now = options.now ?? Date.now();
  const makeId = options.idFactory ?? defaultStudioIdFactory;

  switch (kind) {
    case 'character':
      return { kind: 'character', character: buildStarterCharacter(now, makeId) };
    case 'worldbook':
      return { kind: 'worldbook', ...buildStarterWorldbook(now, makeId) };
    case 'rule_pack':
      return { kind: 'rule_pack', rulePack: buildStarterRulePack(now, makeId) };
    case 'ui_template':
      return { kind: 'ui_template', ...buildStarterUiTemplate(now, makeId) };
  }
}
