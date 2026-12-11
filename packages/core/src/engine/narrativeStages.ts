import type { PromptBlock } from '../llm/messages.js';
import type { LlmMessage } from '../llm/types.js';
import type { ActionVerdict } from '../rules/actionArbiter.js';
import type { RuleTurnEvaluation } from '../rules/ruleEvaluator.js';
import { initializeCharacterStatus } from '../rules/statusSchema.js';
import type {
  Character,
  Message,
  ModelRoute,
  ModelRouteSlot,
  Provider,
  RulePack,
} from '../types/index.js';
import { readSnapshotMeta } from './statusExtraction.js';

export interface RecoveredRuleState {
  readonly previousTurn: number;
  readonly currentValues: Record<string, number>;
}

/** 从当前分支历史末尾恢复上一回合的确定性基础数值真源（杜绝装备/公式重复叠算） */
export function recoverPreviousRuleState(
  historyMessages: readonly Message[],
  rulePack: RulePack,
  primaryCharacter?: Character,
): RecoveredRuleState {
  for (let i = historyMessages.length - 1; i >= 0; i -= 1) {
    const msg = historyMessages[i];
    if (!msg?.statusSnapshot) continue;
    const meta = readSnapshotMeta(msg.statusSnapshot);
    if (meta && meta.source === 'rule_engine' && meta.baseValues) {
      return {
        previousTurn: meta.turn,
        currentValues: { ...meta.baseValues },
      };
    }
  }

  const race = primaryCharacter?.raceId
    ? (rulePack.races.find((r) => r.raceId === primaryCharacter.raceId) ?? null)
    : null;
  const init = initializeCharacterStatus(rulePack.attributes, {
    race,
    characterInitialState: primaryCharacter?.initialRuleState,
  });

  return {
    previousTurn: 0,
    currentValues: init.values,
  };
}

/** 将确定性规则结算结果转化为不可裁剪的系统权威事实块 */
export function formatRuleTruthBlock(
  evaluation: RuleTurnEvaluation,
  verdict?: ActionVerdict,
): PromptBlock {
  const statLines = evaluation.resolvedAttributes.map((attr) => {
    const val = evaluation.effectiveValues[attr.key] ?? evaluation.baseValues[attr.key] ?? 0;
    return `- ${attr.label}(${attr.key}): ${val}/${attr.max}${attr.unit}`;
  });

  const derivedLines = evaluation.formulaTraces
    .filter((t) => t.ok && !evaluation.resolvedAttributes.some((a) => a.key === t.targetKey))
    .map((t) => `- ${t.targetKey}: ${t.value}`);

  const cycleLines = evaluation.cycles.map(
    (c) => `- ${c.cycleName}: ${c.phaseName}（本阶段剩余 ${c.remainingInPhase} 回合）`,
  );

  const decayAlerts = evaluation.decayChanges
    .filter((d) => d.thresholdCrossed)
    .map(
      (d) =>
        `⚠️ 触发阈值状态：${d.label}(${d.key}=${d.next}) - ${d.thresholdLabel ?? '低阈值警告'}`,
    );

  const rejectedSummary =
    evaluation.conflictResolution.rejected.length > 0
      ? `规则冲突裁决已驳回 ${evaluation.conflictResolution.rejected.length} 项低优先级提案。`
      : '';

  const verdictLine = verdict
    ? verdict.allowed
      ? `行动裁决：允许执行（${verdict.kind}）— ${verdict.message}`
      : `⛔ 行动被硬规则拦截（${verdict.kind}）：${verdict.message}。叙事必须忠实体现该拦截结果，禁止绕过！`
    : '';

  return {
    id: `rule_truth_turn_${evaluation.turn}`,
    role: 'system',
    content: [
      `【确定性规则引擎真源 · 第 ${evaluation.turn} 回合】`,
      '以下数值与状态已由确定性代码引擎裁决，为当前世界唯一真相，叙事描写须严格贴合，严禁擅自更改数值：',
      ...statLines,
      ...derivedLines,
      ...cycleLines,
      ...decayAlerts,
      rejectedSummary,
      verdictLine,
    ]
      .filter(Boolean)
      .join('\n'),
    priority: 980,
    pinned: true,
  };
}

/** 构造导演选人提示词（仅在多角色群聊且开启导演阶段时调用） */
export function buildDirectorMessages(input: {
  readonly characters: readonly Character[];
  readonly userInput: string;
  readonly recentSnippet: string;
}): LlmMessage[] {
  const roster = input.characters
    .map((c) => `- id="${c.id}", 姓名="${c.name}": ${c.description.slice(0, 120) || '暂无简介'}`)
    .join('\n');

  return [
    {
      role: 'system',
      content: [
        '你是多角色剧场导演，根据当前剧情和玩家发言，决定本回合应当出场的角色 ID 列表（1 到 3 名）并给出简短舞台提示。',
        '严格仅输出合法 JSON：{"speakerIds":["char_id"],"stageDirection":"简短舞台方向"}',
        `【候选在场角色】\n${roster}`,
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        input.recentSnippet ? `【近期剧情摘要】\n${input.recentSnippet}` : '',
        `【玩家本回合发言】\n${input.userInput}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

/** 解析导演选人 JSON，严格将输出白名单约束在候选角色集内 */
export function parseDirectorOutput(
  rawText: string,
  candidateIds: readonly string[],
): { readonly speakerIds: string[]; readonly stageDirection?: string } {
  const allowed = new Set(candidateIds);
  const start = rawText.indexOf('{');
  const end = rawText.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const obj = JSON.parse(rawText.slice(start, end + 1)) as Record<string, unknown>;
      const rawIds = Array.isArray(obj['speakerIds']) ? obj['speakerIds'] : [];
      const filtered = rawIds
        .filter((x): x is string => typeof x === 'string' && allowed.has(x))
        .filter((id, idx, arr) => arr.indexOf(id) === idx);
      const direction =
        typeof obj['stageDirection'] === 'string' && obj['stageDirection'].trim()
          ? obj['stageDirection'].trim()
          : undefined;
      if (filtered.length > 0) {
        return {
          speakerIds: filtered,
          ...(direction ? { stageDirection: direction } : {}),
        };
      }
    } catch {
      // 容错回退
    }
  }
  return { speakerIds: [...candidateIds] };
}

/** 构造独立旁白收束提示词 */
export function buildNarratorMessages(input: {
  readonly userInput: string;
  readonly characterReplies: ReadonlyArray<{ readonly name: string; readonly content: string }>;
  readonly ruleTruthText?: string;
}): LlmMessage[] {
  const repliesText = input.characterReplies.map((r) => `【${r.name}】\n${r.content}`).join('\n\n');

  return [
    {
      role: 'system',
      content: [
        '你是独立叙事旁白（镜头观察者），负责在各角色行动与对白完成后，用 1~2 段精炼克制的笔触收束本回合氛围、环境变化与局势推进。',
        '严禁重复大段角色台词，严禁替玩家决定下一步行动。',
        input.ruleTruthText ?? '',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
    {
      role: 'user',
      content: [
        `【本回合玩家行动】\n${input.userInput}`,
        repliesText ? `【各角色本回合反应】\n${repliesText}` : '',
        '请输出本回合旁白收束：',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
}

export type ResolvedCallTarget =
  | {
      readonly kind: 'slot';
      readonly slot: ModelRouteSlot;
      readonly stream: boolean;
    }
  | {
      readonly kind: 'provider';
      readonly provider: Provider;
      readonly modelId: string;
      readonly stream: boolean;
    };

/**
 * 解析某子阶段应使用的路由或回退 Provider：
 * 若专用槽位（如 rule_arbiter / director / narrator）已配置则优先使用，否则平滑回退主会话槽位或首个启用 Provider。
 */
export function resolveStageCallTarget(
  preferredSlot: ModelRouteSlot,
  fallbackSlot: ModelRouteSlot,
  routes: readonly ModelRoute[],
  providers: readonly Provider[],
  allowStream: boolean,
): ResolvedCallTarget {
  const preferredRoute = routes.find((r) => r.slot === preferredSlot);
  if (preferredRoute) {
    return {
      kind: 'slot',
      slot: preferredRoute.slot,
      stream: allowStream && (preferredRoute.params.stream ?? true),
    };
  }
  const fallbackRoute = routes.find((r) => r.slot === fallbackSlot);
  if (fallbackRoute) {
    return {
      kind: 'slot',
      slot: fallbackRoute.slot,
      stream: allowStream && (fallbackRoute.params.stream ?? true),
    };
  }
  const enabledProvider = providers.find((p) => p.enabled);
  if (!enabledProvider) {
    throw new Error('尚未配置可用的模型服务商，请先在「系统设置」或新手引导中配置 API。');
  }
  return {
    kind: 'provider',
    provider: enabledProvider,
    modelId: enabledProvider.defaultModel,
    stream: allowStream,
  };
}
