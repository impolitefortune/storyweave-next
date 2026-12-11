import type { RulePack, UiTemplate } from '../types/index.js';

/** 内置原创轻聊状态栏模板 ID */
export const BUILTIN_QUICK_STATUS_TEMPLATE_ID = 'tpl_builtin_quick_card';
/** 内置原创跑团仪表盘状态栏模板 ID */
export const BUILTIN_RPG_STATUS_TEMPLATE_ID = 'tpl_builtin_rpg_hud';
/** 内置原创标准冒险者规则包 ID */
export const BUILTIN_RPG_RULE_PACK_ID = 'rp_builtin_adventure_v1';

const QUICK_CARD_HTML = `<div class="sw-hud" id="hud">
  <div class="sw-hud-head">
    <span class="sw-badge" id="srcBadge">轻聊状态</span>
    <span class="sw-turn" id="turnBadge">场景实时同步</span>
  </div>
  <div class="sw-grid" id="kvGrid"></div>
</div>`;

const QUICK_CARD_CSS = `* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: transparent;
  color: var(--sw-text, #e2e8f0);
  padding: 2px;
}
.sw-hud {
  background: var(--sw-surface-low, #181a20);
  border: var(--sw-border-width, 1px) solid var(--sw-outline-variant, #2f3542);
  border-radius: var(--sw-card-radius, 12px);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sw-hud-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--sw-text-muted, #94a3b8);
}
.sw-badge {
  background: var(--sw-primary-container, #1e293b);
  color: var(--sw-on-primary-container, #f8fafc);
  border-radius: 999px;
  padding: 2px 8px;
  font-weight: 600;
}
.sw-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 6px;
}
.sw-cell {
  background: var(--sw-surface, #1e222b);
  border: 1px solid var(--sw-outline-variant, #2f3542);
  border-radius: 8px;
  padding: 6px 8px;
}
.sw-k { font-size: 10px; color: var(--sw-text-muted, #94a3b8); margin-bottom: 2px; }
.sw-v { font-size: 12px; font-weight: 600; word-break: break-word; }`;

const QUICK_CARD_JS = `const LABELS = { location: '当前地点', time: '时间', mood: '心境氛围', relation: '关系印象', note: '关键备忘' };
function render(state) {
  const grid = document.getElementById('kvGrid');
  const src = document.getElementById('srcBadge');
  const turn = document.getElementById('turnBadge');
  if (!grid) return;
  src.textContent = state.source === 'rule_engine' ? '规则确定性真源' : '轻聊场景提取';
  turn.textContent = state.turn > 0 ? '第 ' + state.turn + ' 回合' : '实时状态';
  const entries = Object.entries(state.values || {}).filter(([k]) => !k.startsWith('cycle.'));
  grid.innerHTML = '';
  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'sw-cell';
    empty.textContent = '等待本回合状态更新…';
    grid.appendChild(empty);
    return;
  }
  for (const [k, v] of entries) {
    const cell = document.createElement('div');
    cell.className = 'sw-cell';
    const kEl = document.createElement('div');
    kEl.className = 'sw-k';
    kEl.textContent = LABELS[k] || k;
    const vEl = document.createElement('div');
    vEl.className = 'sw-v';
    vEl.textContent = typeof v === 'object' ? JSON.stringify(v) : String(v);
    cell.appendChild(kEl);
    cell.appendChild(vEl);
    grid.appendChild(cell);
  }
}
window.onStoryWeaveState = render;`;

const RPG_HUD_HTML = `<div class="rpg-hud">
  <div class="rpg-top">
    <span class="rpg-pill" id="rpgSource">确定性规则真源</span>
    <span class="rpg-turn" id="rpgTurn">回合 0</span>
  </div>
  <div class="rpg-cycles" id="rpgCycles"></div>
  <div class="rpg-bars" id="rpgBars"></div>
  <div class="rpg-extras" id="rpgExtras"></div>
  <div class="rpg-alert" id="rpgAlert" hidden></div>
</div>`;

const RPG_HUD_CSS = `* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: transparent;
  color: var(--sw-text, #e2e8f0);
  padding: 2px;
}
.rpg-hud {
  background: var(--sw-surface-low, #16181f);
  border: var(--sw-border-width, 1px) solid var(--sw-outline-variant, #2d3444);
  border-radius: var(--sw-card-radius, 12px);
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rpg-top { display: flex; align-items: center; justify-content: space-between; font-size: 11px; }
.rpg-pill {
  background: var(--sw-primary, #38bdf8);
  color: var(--sw-on-primary, #0f172a);
  padding: 2px 8px;
  border-radius: 999px;
  font-weight: 700;
  font-size: 10px;
}
.rpg-turn { color: var(--sw-text-muted, #94a3b8); font-weight: 600; }
.rpg-cycles { display: flex; flex-wrap: wrap; gap: 6px; }
.rpg-cycle-chip {
  background: var(--sw-primary-container, #1e293b);
  color: var(--sw-on-primary-container, #e2e8f0);
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
}
.rpg-bars { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 7px; }
.rpg-stat {
  background: var(--sw-surface, #1e222b);
  border: 1px solid var(--sw-outline-variant, #2d3444);
  border-radius: 8px;
  padding: 6px 8px;
}
.rpg-stat-row { display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 4px; }
.rpg-stat-label { color: var(--sw-text-muted, #94a3b8); }
.rpg-stat-val { font-weight: 700; font-variant-numeric: tabular-nums; }
.rpg-track {
  height: 6px;
  border-radius: 999px;
  background: var(--sw-surface-high, #282d38);
  overflow: hidden;
}
.rpg-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--sw-primary, #38bdf8);
  transition: width 220ms ease;
}
.rpg-extras { display: flex; flex-wrap: wrap; gap: 6px; }
.rpg-extra-tag {
  background: var(--sw-surface, #1e222b);
  border: 1px solid var(--sw-outline-variant, #2d3444);
  border-radius: 6px;
  padding: 2px 7px;
  font-size: 11px;
}
.rpg-alert {
  background: rgba(239, 68, 68, 0.14);
  border: 1px solid var(--sw-error, #ef4444);
  color: var(--sw-error, #f87171);
  border-radius: 8px;
  padding: 5px 8px;
  font-size: 11px;
}`;

const RPG_HUD_JS = `function renderRpg(state) {
  const srcEl = document.getElementById('rpgSource');
  const turnEl = document.getElementById('rpgTurn');
  const cyclesEl = document.getElementById('rpgCycles');
  const barsEl = document.getElementById('rpgBars');
  const extrasEl = document.getElementById('rpgExtras');
  const alertEl = document.getElementById('rpgAlert');
  if (!barsEl) return;

  srcEl.textContent = state.source === 'rule_engine' ? '规则引擎确定性真源' : '提取状态快照';
  turnEl.textContent = '第 ' + (state.turn || 0) + ' 回合';

  cyclesEl.innerHTML = '';
  const cycles = (state.meta && state.meta.cycles) || [];
  for (const c of cycles) {
    const chip = document.createElement('span');
    chip.className = 'rpg-cycle-chip';
    chip.textContent = c.name + ' · ' + c.phaseName + '（余 ' + c.remainingInPhase + '）';
    cyclesEl.appendChild(chip);
  }

  const values = state.values || {};
  const defs = (state.meta && state.meta.attributeDefs) || [];
  const defKeys = new Set(defs.map((d) => d.key));
  barsEl.innerHTML = '';

  for (const def of defs) {
    const rawVal = values[def.key];
    const num = typeof rawVal === 'number' ? rawVal : def.min;
    const span = Math.max(1, def.max - def.min);
    const pct = Math.max(0, Math.min(100, ((num - def.min) / span) * 100));

    const box = document.createElement('div');
    box.className = 'rpg-stat';
    const row = document.createElement('div');
    row.className = 'rpg-stat-row';
    const lbl = document.createElement('span');
    lbl.className = 'rpg-stat-label';
    lbl.textContent = def.label;
    const val = document.createElement('span');
    val.className = 'rpg-stat-val';
    val.textContent = String(num) + '/' + String(def.max) + (def.unit || '');
    row.appendChild(lbl);
    row.appendChild(val);

    const track = document.createElement('div');
    track.className = 'rpg-track';
    const fill = document.createElement('div');
    fill.className = 'rpg-fill';
    fill.style.width = pct.toFixed(1) + '%';
    track.appendChild(fill);

    box.appendChild(row);
    box.appendChild(track);
    barsEl.appendChild(box);
  }

  extrasEl.innerHTML = '';
  for (const [k, v] of Object.entries(values)) {
    if (defKeys.has(k) || k.startsWith('cycle.')) continue;
    const tag = document.createElement('span');
    tag.className = 'rpg-extra-tag';
    tag.textContent = k + ': ' + String(v);
    extrasEl.appendChild(tag);
  }

  if (state.meta && state.meta.blockedReason) {
    alertEl.hidden = false;
    alertEl.textContent = '规则拦截：' + state.meta.blockedReason;
  } else {
    alertEl.hidden = true;
  }
}
window.onStoryWeaveState = renderRpg;`;

/** 创建 100% 独立原创内置动态 UI 状态栏模板（轻聊通用卡 + 跑团仪表盘） */
export function createBuiltinUiTemplates(now = Date.now()): UiTemplate[] {
  return [
    {
      id: BUILTIN_QUICK_STATUS_TEMPLATE_ID,
      name: '极简场景状态卡（轻聊推荐）',
      description: '100% 原创轻量化响应式卡片，自动适配 6 套混色主题，展示地点、时间、氛围与关系。',
      scope: 'global',
      boundTargetId: null,
      html: QUICK_CARD_HTML,
      css: QUICK_CARD_CSS,
      js: QUICK_CARD_JS,
      variableSchema: {
        location: '当前所处具体地点',
        time: '当前时间段或天气',
        mood: '角色当前情绪与现场氛围',
        relation: '双方当前互动关系简述',
      },
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: BUILTIN_RPG_STATUS_TEMPLATE_ID,
      name: '冒险者仪表盘（跑团规则推荐）',
      description:
        '由确定性规则引擎直接驱动的进度条状态栏，实时呈现属性上下界、昼夜周期与派生评分。',
      scope: 'global',
      boundTargetId: null,
      html: RPG_HUD_HTML,
      css: RPG_HUD_CSS,
      js: RPG_HUD_JS,
      variableSchema: {
        hp: '生命值（0-100）',
        stamina: '体力值（每回合确定性衰减）',
        focus: '专注值（每回合自然恢复）',
        readiness: '派生综合战备评分',
      },
      enabled: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

/** 创建 100% 独立原创内置 RPG 确定性规则包（开箱即用） */
export function createBuiltinRpgRulePack(now = Date.now()): RulePack {
  return {
    id: BUILTIN_RPG_RULE_PACK_ID,
    name: '星尘旅团 · 基础冒险规则包',
    version: '1.0.0',
    description:
      'StoryWeave Next 原创标准跑团示例规则包：包含生命/体力/专注/士气属性、种族覆写、体力自然衰减、昼夜四段周期与综合战备公式。',
    attributes: [
      {
        key: 'hp',
        label: '生命',
        min: 0,
        max: 100,
        initial: 100,
        decayPerTurn: 0,
        decayGranularity: 'per_turn',
        thresholdValue: 20,
        thresholdLabel: '濒危重伤',
        unit: '',
      },
      {
        key: 'stamina',
        label: '体力',
        min: 0,
        max: 100,
        initial: 90,
        decayPerTurn: 5,
        decayGranularity: 'per_turn',
        thresholdValue: 20,
        thresholdLabel: '精疲力竭',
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
        unit: '',
      },
      {
        key: 'morale',
        label: '士气',
        min: 0,
        max: 100,
        initial: 75,
        decayPerTurn: 0,
        decayGranularity: 'per_turn',
        unit: '',
      },
    ],
    races: [
      {
        raceId: 'race_human_traveler',
        name: '人类旅者',
        attrOverrides: {},
      },
      {
        raceId: 'race_night_elf',
        name: '夜行精灵',
        attrOverrides: {
          focus: { max: 120, initial: 100 },
          stamina: { max: 85, initial: 80 },
        },
      },
      {
        raceId: 'race_iron_dwarf',
        name: '铁炉矮人',
        attrOverrides: {
          hp: { max: 125, initial: 120 },
          focus: { max: 90, initial: 70 },
        },
      },
    ],
    formulas: [
      {
        key: 'readiness',
        targetKey: 'readiness',
        expression: 'clamp(round(hp * 0.4 + stamina * 0.35 + focus * 0.25), 0, 100)',
        description: '基于生命、体力、专注加权得出的综合战备评分',
      },
    ],
    cycles: [
      {
        id: 'day_night',
        name: '昼夜节律',
        phases: ['晨曦', '正午', '黄昏', '深夜'],
        durations: [2, 2, 2, 2],
        offset: 0,
        unit: 'turn',
      },
    ],
    equipments: [
      {
        id: 'eq_ration_pack',
        name: '旅行干粮袋',
        slot: 'accessory',
        modifiers: [{ attrKey: 'stamina', value: 10, unit: 'FLAT' }],
        variants: {},
      },
      {
        id: 'eq_star_charm',
        name: '星纹护符',
        slot: 'amulet',
        modifiers: [{ attrKey: 'focus', value: 15, unit: 'PERCENT' }],
        variants: {},
      },
    ],
    conflictOrder: ['manual', 'hard_rule', 'ai_proposal'],
    createdAt: now,
    updatedAt: now,
  };
}
