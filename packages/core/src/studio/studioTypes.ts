import type { SandboxStatusPayload } from '../engine/statusExtraction.js';
import type { StageUsageEntry } from '../engine/turnContext.js';
import type { LlmResult } from '../llm/types.js';
import type { Character, RulePack, UiTemplate, Worldbook, WorldbookEntry } from '../types/index.js';

/** AI 创作工坊支持的 4 类资产类型 */
export type StudioAssetKind = 'character' | 'worldbook' | 'rule_pack' | 'ui_template';

export const STUDIO_ASSET_KINDS: readonly StudioAssetKind[] = [
  'character',
  'worldbook',
  'rule_pack',
  'ui_template',
];

export interface StudioAssetMeta {
  readonly kind: StudioAssetKind;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly quickPrompts: readonly string[];
}

export const STUDIO_ASSET_META: Record<StudioAssetKind, StudioAssetMeta> = {
  character: {
    kind: 'character',
    label: '角色卡',
    shortLabel: '角色',
    description: '生成完整角色人设、背景场景、首条开场白与备选开场白',
    quickPrompts: [
      '设计一位蒸汽雾都的古董钟表修复师，外冷内热，自带隐藏委托线',
      '做一个毒舌但极其护短的星际货运船医，开场在失压货舱里相识',
      '帮我把当前角色的开场白改得更有悬疑感，并补充 2 条备选开场白',
    ],
  },
  worldbook: {
    kind: 'worldbook',
    label: '世界书',
    shortLabel: '世界书',
    description: '批量生成带关键词、常驻/深度触发与排序的设定词条集',
    quickPrompts: [
      '为「雾港蒸汽奇幻」世界生成 4 条词条：律令、货币、禁忌与主要派系',
      '生成一套近未来轨道空间站生存世界书，包含常驻总览与 3 条触发设定',
      '给当前世界书再补两条反派组织与地下黑市的关键词词条',
    ],
  },
  rule_pack: {
    kind: 'rule_pack',
    label: '跑团规则包',
    shortLabel: '规则包',
    description: '生成属性、种族覆写、派生公式、昼夜/潮汐周期与装备加成',
    quickPrompts: [
      '设计一套克苏鲁风格的理智与体力调查规则包，含 4 项属性、2 个职业/种族和昼夜周期',
      '设计一套武侠内力与招式规则包，含内力/气血衰减、兵器装备加成和战力公式',
      '在当前规则包里增加一件稀有装备，并把核心属性衰减调温柔一点',
    ],
  },
  ui_template: {
    kind: 'ui_template',
    label: '状态栏模板',
    shortLabel: '状态栏',
    description: '生成零外链 CSP 安全沙箱 HTML/CSS/JS 状态栏，支持主题变量联动',
    quickPrompts: [
      '做一个极简紧凑的顶部仪表盘状态栏，用进度条展示属性并显示周期阶段',
      '设计一个侦探档案卡片风格的状态栏模板，重点突出理智告警与当前地点',
      '优化当前状态栏的移动端换行排版，让低数值属性高亮提示',
    ],
  },
};

export interface StudioChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly content: string;
  readonly createdAt: number;
}

/** 经严格 Zod 校验并物化后的工坊资产（可直接原子写入存储层） */
export type StudioMaterializedAsset =
  | { readonly kind: 'character'; readonly character: Character }
  | {
      readonly kind: 'worldbook';
      readonly worldbook: Worldbook;
      readonly entries: readonly WorldbookEntry[];
    }
  | { readonly kind: 'rule_pack'; readonly rulePack: RulePack }
  | {
      readonly kind: 'ui_template';
      readonly template: UiTemplate;
      readonly previewPayload: SandboxStatusPayload;
    };

export type StudioParseResult =
  | {
      readonly ok: true;
      readonly reply: string;
      readonly asset: StudioMaterializedAsset;
      readonly warnings: readonly string[];
      readonly rawJson: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly rawText: string;
    };

export interface StudioGenerationResult {
  readonly parsed: StudioParseResult;
  readonly llmResult: LlmResult;
  readonly usageEntry: StageUsageEntry;
}
