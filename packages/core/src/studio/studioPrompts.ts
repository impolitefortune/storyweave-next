import type { LlmMessage } from '../llm/types.js';
import type { StudioAssetKind, StudioChatMessage } from './studioTypes.js';

const KIND_SCHEMA_GUIDES: Record<StudioAssetKind, string> = {
  character: `{
  "reply": "用 1~3 句简洁中文说明创作思路或本轮改动",
  "asset": {
    "name": "角色名称（必填，1~160字）",
    "description": "外貌、背景与身份设定",
    "personality": "性格特征与说话风格",
    "scenario": "当前开场情境",
    "firstMessage": "沉浸感强的首条开场白（不要代写用户台词）",
    "alternateGreetings": ["可选备选开场白1"],
    "exampleDialogue": "示例对话（可用 {{user}} 与 {{char}}）",
    "systemPrompt": "角色专属演绎注意事项",
    "postHistoryInstructions": "",
    "creatorNotes": "作者备注",
    "tags": ["标签1", "标签2"]
  }
}`,
  worldbook: `{
  "reply": "用 1~3 句简洁中文说明世界观结构或本轮增补",
  "asset": {
    "name": "世界书名称（必填）",
    "description": "世界书简介",
    "scope": "global",
    "entries": [
      {
        "title": "词条标题（必填）",
        "keys": ["触发主关键词1", "主关键词2"],
        "secondaryKeys": [],
        "constant": false,
        "selective": false,
        "useRegex": false,
        "caseSensitive": false,
        "position": "after_char",
        "depth": 4,
        "order": 100,
        "probability": 100,
        "content": "词条正文（精炼高信息密度）"
      }
    ]
  }
}
说明：position 仅允许 "before_system" | "after_system" | "before_char" | "after_char" | "at_depth"；总览类词条可设 constant=true。`,
  rule_pack: `{
  "reply": "用 1~3 句简洁中文说明数值平衡与本轮修改",
  "asset": {
    "name": "规则包名称（必填）",
    "version": "1.0.0",
    "description": "规则包用途说明",
    "attributes": [
      {
        "key": "hp", "label": "生命", "min": 0, "max": 100, "initial": 80,
        "decayPerTurn": 0, "decayGranularity": "per_turn",
        "thresholdValue": 20, "thresholdLabel": "濒危", "unit": ""
      }
    ],
    "races": [
      { "raceId": "human", "name": "人族", "attrOverrides": { "hp": { "max": 110, "initial": 90 } } }
    ],
    "formulas": [
      { "key": "readiness", "targetKey": "readiness", "expression": "clamp(round(hp * 0.8), 0, 100)", "description": "战备值" }
    ],
    "cycles": [
      { "id": "day_cycle", "name": "昼夜", "phases": ["白昼", "夜晚"], "durations": [3, 2], "offset": 0, "unit": "turn" }
    ],
    "equipments": [
      { "id": "cloak", "name": "旅行斗篷", "slot": "body", "modifiers": [{ "attrKey": "hp", "value": 10, "unit": "FLAT" }], "variants": {} }
    ],
    "conflictOrder": ["manual", "hard_rule", "ai_proposal"]
  }
}
硬约束：① 每个属性必须满足 min <= initial <= max；② formula 仅允许四则运算 + - * / () 与内置函数 min/max/abs/floor/ceil/round/clamp；③ cycle 的 phases 与 durations 长度必须严格相等且 durations 全为正整数；④ equipment modifier unit 仅允许 "FLAT" 或 "PERCENT"。`,
  ui_template: `{
  "reply": "用 1~3 句简洁中文说明布局与视觉亮点",
  "asset": {
    "name": "状态栏模板名称（必填）",
    "description": "模板风格简介",
    "scope": "global",
    "html": "<div class=\\"card\\">...</div>",
    "css": ".card { background: var(--sw-surface-high); color: var(--sw-text); ... }",
    "js": "window.onStoryWeaveState = function (state) { ... };",
    "variableSchema": { "hp": { "label": "体力", "min": 0, "max": 100 } },
    "sampleValues": { "hp": 80, "mood": "冷静" }
  }
}
硬约束：① 运行在严格沙箱 iframe（CSP default-src 'none'），严禁使用任何外部 URL、CDN 字体、外链图片或 fetch；② 必须优先使用 --sw-surface / --sw-surface-high / --sw-primary / --sw-text / --sw-text-muted / --sw-outline-variant 等主题变量以自适应亮暗模式；③ 必须在 js 中注册 window.onStoryWeaveState = function(state) {} 并用 textContent 安全更新 DOM。`,
};

/** 构造创作工坊静态 System Prompt（置于 messages[0] 保护 Prompt Cache） */
export function buildStudioSystemPrompt(kind: StudioAssetKind): string {
  return [
    '你是 StoryWeave Next 的资深互动叙事与跑团内容架构师。',
    '你的职责是根据用户需求，从零设计或在现有草案基础上迭代打磨可直接导入运行的高质量原创素材。',
    '所有产出必须严格以一个合法 JSON 对象输出（推荐使用 ```json ... ``` 包裹，不要输出多余乱码或注释），结构必须严格匹配以下格式：',
    KIND_SCHEMA_GUIDES[kind],
    '若用户要求修改现有草案，请保留未被要求删除的既有字段，并输出修改后的完整 asset 对象。',
  ].join('\n\n');
}

export interface BuildStudioMessagesInput {
  readonly kind: StudioAssetKind;
  readonly history: readonly StudioChatMessage[];
  readonly userInput: string;
  readonly currentAssetJson?: string | null;
}

/** 构造创作工坊标准多轮 messages[]（静态系统提示靠前，历史精简，当前草案仅在最新轮注入） */
export function buildStudioMessages(input: BuildStudioMessagesInput): LlmMessage[] {
  const messages: LlmMessage[] = [{ role: 'system', content: buildStudioSystemPrompt(input.kind) }];

  // 仅保留最近 10 轮对话历史，控制上下文体积并稳定前缀
  const recentHistory = input.history.slice(-10);
  for (const item of recentHistory) {
    const trimmed = item.content.trim();
    if (!trimmed) continue;
    messages.push({ role: item.role, content: trimmed });
  }

  const latestParts: string[] = [];
  if (input.currentAssetJson && input.currentAssetJson.trim().length > 0) {
    latestParts.push(
      `【当前已有草案 JSON（请在此基础上按本次需求修改并返回完整 JSON）】\n\`\`\`json\n${input.currentAssetJson.trim()}\n\`\`\``,
    );
  }
  latestParts.push(`【用户需求】\n${input.userInput.trim()}`);

  messages.push({ role: 'user', content: latestParts.join('\n\n') });
  return messages;
}
