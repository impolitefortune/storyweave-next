import type { LlmGateway } from '../llm/gateway.js';
import type { PromptBlock } from '../llm/messages.js';
import { LlmAbortedError, type LlmMessage, type LlmResult } from '../llm/types.js';
import type { BuildQuickChatPromptResult } from '../prompt/promptBuilder.js';
import { buildQuickChatPrompt } from '../prompt/promptBuilder.js';
import { applyRegexPipeline } from '../prompt/regexPipeline.js';
import {
  arbitrateAction,
  type ActionArbitrationContext,
  type ActionIntent,
  type ActionVerdict,
} from '../rules/actionArbiter.js';
import type { StateChangeProposal } from '../rules/conflictArbiter.js';
import type { EquippedItemInput } from '../rules/equipmentEngine.js';
import { evaluateRuleTurn, type RuleTurnEvaluation } from '../rules/ruleEvaluator.js';
import type {
  AbortSignalLike,
  Character,
  Memory,
  Message,
  MessageVisibility,
  ModelRoute,
  ModelRouteSlot,
  Persona,
  PresetModule,
  Provider,
  RegexRule,
  RulePack,
  Session,
  TurnTrace,
  UiTemplate,
  UsageCategory,
  Worldbook,
  WorldbookEntry,
} from '../types/index.js';
import {
  buildDirectorMessages,
  buildNarratorMessages,
  formatRuleTruthBlock,
  parseDirectorOutput,
  recoverPreviousRuleState,
  resolveStageCallTarget,
} from './narrativeStages.js';
import {
  buildQuickStatusPromptBlock,
  buildRuleAgentMessages,
  buildRuleMessageSnapshot,
  extractQuickStatusFromText,
  parseRuleAgentOutput,
  readSnapshotMeta,
} from './statusExtraction.js';
import {
  getMessageActiveContent,
  isVisibilityAllowedForCharacter,
  projectPromptForCharacter,
} from './visibilityProjection.js';

export type DualTrackStage = 'rules' | 'director' | 'characters' | 'narrator' | 'quick';

export interface DualTrackGeneratedMessage {
  readonly speakerCharacterId: string | null;
  readonly content: string;
  readonly reasoning?: string;
  readonly modelId: string;
  readonly visibility: MessageVisibility;
  readonly statusSnapshot: Record<string, unknown> | null;
}

export interface DualTrackUsageEntry {
  readonly providerId: string;
  readonly modelId: string;
  readonly category: UsageCategory;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
}

export interface DualTrackTurnInput {
  readonly gateway: LlmGateway;
  readonly session: Session;
  readonly characters: readonly Character[];
  readonly persona?: Persona;
  readonly presetModules?: readonly PresetModule[];
  readonly worldbooks?: readonly Worldbook[];
  readonly worldbookEntries?: readonly WorldbookEntry[];
  readonly regexRules?: readonly RegexRule[];
  readonly memories?: readonly Memory[];
  readonly rulePack?: RulePack | null;
  readonly uiTemplate?: UiTemplate | null;
  readonly historyMessages: readonly Message[];
  /** 本轮用户原始输入（重生成时可不传） */
  readonly userInput?: string;
  /** 本轮用户输入的可见性（默认公开） */
  readonly userInputVisibility?: MessageVisibility;
  /** 可选结构化行动意图（优先于文本启发式兜底，零误判） */
  readonly structuredIntent?: ActionIntent;
  /** 可选人工/硬规则状态变更提案 */
  readonly manualProposals?: readonly StateChangeProposal[];
  /** 可选硬规则与地点裁决上下文 */
  readonly actionContext?: ActionArbitrationContext;
  /** 可选装备列表 */
  readonly equippedItems?: readonly EquippedItemInput[];
  readonly providers: readonly Provider[];
  readonly modelRoutes: readonly ModelRoute[];
  readonly signal: AbortSignalLike;
  /** 为 true 时跳过 rule_arbiter LLM 抽取，直接纯确定性结算 */
  readonly skipRuleAgentLlm?: boolean;
  /** 多角色并行时手动限定本回合发言角色 ID（可选） */
  readonly forcedSpeakerIds?: readonly string[];
  readonly onStageChange?: (stage: DualTrackStage) => void;
  readonly onDelta?: (delta: {
    readonly text?: string;
    readonly reasoning?: string;
    readonly speakerCharacterId?: string | null;
  }) => void;
}

export interface DualTrackTurnResult {
  readonly messagesToAppend: DualTrackGeneratedMessage[];
  readonly primaryPromptResult: BuildQuickChatPromptResult;
  readonly characterPromptMap: Record<string, BuildQuickChatPromptResult>;
  readonly ruleSettlement: Record<string, unknown> | null;
  readonly agentLogs: TurnTrace['agentLogs'];
  readonly usageEntries: DualTrackUsageEntry[];
  readonly finalStatusSnapshot: Record<string, unknown> | null;
}

function assertNotAborted(signal: AbortSignalLike): void {
  if (signal.aborted) {
    throw new LlmAbortedError();
  }
}

function toUsageEntry(result: LlmResult, category: UsageCategory): DualTrackUsageEntry {
  return {
    providerId: result.providerId,
    modelId: result.modelId,
    category,
    inputTokens: result.usage.inputTokens,
    cachedTokens: result.usage.cachedTokens,
    outputTokens: result.usage.outputTokens,
    latencyMs: result.latencyMs,
  };
}

async function callStageLlm(input: {
  readonly gateway: LlmGateway;
  readonly preferredSlot: ModelRouteSlot;
  readonly fallbackSlot: ModelRouteSlot;
  readonly routes: readonly ModelRoute[];
  readonly providers: readonly Provider[];
  readonly messages: readonly LlmMessage[];
  readonly signal: AbortSignalLike;
  readonly allowStream: boolean;
  readonly jsonMode?: boolean;
  readonly onDelta?: (delta: { readonly text?: string; readonly reasoning?: string }) => void;
}): Promise<LlmResult> {
  assertNotAborted(input.signal);
  const target = resolveStageCallTarget(
    input.preferredSlot,
    input.fallbackSlot,
    input.routes,
    input.providers,
    input.allowStream,
  );
  const req = {
    ...(target.kind === 'slot'
      ? { slot: target.slot }
      : { provider: target.provider, modelId: target.modelId }),
    messages: input.messages,
    ...(input.jsonMode ? { responseFormat: { type: 'json_object' as const } } : {}),
    signal: input.signal,
    ...(input.onDelta ? { onDelta: input.onDelta } : {}),
  };
  const result = target.stream
    ? await input.gateway.stream(req)
    : await input.gateway.complete(req);
  assertNotAborted(input.signal);
  return result;
}

/** 找出历史路径中最近一次有效状态快照（供轻聊浅合并或回退使用） */
function findLastSnapshot(messages: readonly Message[]): Record<string, unknown> | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const snap = messages[i]?.statusSnapshot;
    if (snap) return snap;
  }
  return null;
}

/**
 * 双轨可插拔回合编排主入口：
 * - 轨 1 (`quick`)：单聊高速缓存直出 / 群聊按可见性投影推演 + 可选轻聊状态变量提取；
 * - 轨 2 (`narrative`)：规则确定性结算 → 导演选人 → 多角色物理隔离并发推演 (`Promise.allSettled` + 共享 `AbortSignal`) → 独立旁白收束。
 */
export async function runDualTrackTurn(input: DualTrackTurnInput): Promise<DualTrackTurnResult> {
  assertNotAborted(input.signal);

  const { session, characters, historyMessages, regexRules = [], memories = [] } = input;
  const userVisibility: MessageVisibility = input.userInputVisibility ?? { mode: 'public' };
  const effectiveUserText =
    input.userInput ??
    (() => {
      const lastUser = [...historyMessages].reverse().find((m) => m.role === 'user');
      return lastUser ? getMessageActiveContent(lastUser) : '';
    })();

  const agentLogs: TurnTrace['agentLogs'] = [];
  const usageEntries: DualTrackUsageEntry[] = [];
  const characterPromptMap: Record<string, BuildQuickChatPromptResult> = {};
  let ruleSettlement: Record<string, unknown> | null = null;
  let ruleEvaluation: RuleTurnEvaluation | null = null;
  let actionVerdict: ActionVerdict | undefined;
  let ruleTruthBlock: PromptBlock | null = null;
  let finalStatusSnapshot: Record<string, unknown> | null = null;

  const isNarrative = session.mode === 'narrative';
  const cfg = session.narrativeConfig;
  const enablePrivateIsolation =
    session.isGroup && (cfg.enablePrivateMemory || userVisibility.mode === 'private');

  // 过滤本回合可见的候选角色（私密行动绝不唤醒无关角色）
  let candidateCharacters = characters.filter(
    (c) => !enablePrivateIsolation || isVisibilityAllowedForCharacter(userVisibility, c.id),
  );
  if (input.forcedSpeakerIds && input.forcedSpeakerIds.length > 0) {
    const forced = new Set(input.forcedSpeakerIds);
    const narrowed = candidateCharacters.filter((c) => forced.has(c.id));
    if (narrowed.length > 0) candidateCharacters = narrowed;
  }

  // ==================== 阶段 A：叙事模式确定性规则结算 ====================
  if (isNarrative && cfg.enableRuleEngine && input.rulePack) {
    input.onStageChange?.('rules');
    const recovered = recoverPreviousRuleState(historyMessages, input.rulePack, characters[0]);
    const nextTurn = recovered.previousTurn + 1;

    let structuredIntent = input.structuredIntent;
    const allProposals: StateChangeProposal[] = [...(input.manualProposals ?? [])];

    if (!input.skipRuleAgentLlm && effectiveUserText.trim()) {
      const ruleMsgs = buildRuleAgentMessages({
        rulePack: input.rulePack,
        currentValues: recovered.currentValues,
        userInput: effectiveUserText,
        locationIds: input.actionContext?.locations?.map((l) => l.id),
      });
      const startedAt = Date.now();
      const ruleLlm = await callStageLlm({
        gateway: input.gateway,
        preferredSlot: 'rule_arbiter',
        fallbackSlot: session.activeRouteSlot,
        routes: input.modelRoutes,
        providers: input.providers,
        messages: ruleMsgs,
        signal: input.signal,
        allowStream: false,
        jsonMode: true,
      });
      usageEntries.push(toUsageEntry(ruleLlm, 'rule_agent'));
      const parsed = parseRuleAgentOutput(ruleLlm.text, Date.now());
      if (!structuredIntent && parsed.actionIntent) {
        structuredIntent = parsed.actionIntent;
      }
      allProposals.push(...parsed.proposals);
      agentLogs.push({
        agent: 'rule_arbiter',
        inputSummary: effectiveUserText.slice(0, 120),
        outputSummary: parsed.valid
          ? `结构化意图=${parsed.actionIntent?.type ?? 'none'}, 提案数=${parsed.proposals.length}`
          : `JSON解析降级，原文=${ruleLlm.text.slice(0, 100)}`,
        latencyMs: ruleLlm.latencyMs || Date.now() - startedAt,
      });
    }

    // 行动硬规则裁决：优先走结构化 ActionIntent，避免启发式文本误判
    if (input.actionContext && (structuredIntent || effectiveUserText.trim())) {
      actionVerdict = arbitrateAction(structuredIntent ?? effectiveUserText, input.actionContext);
    }

    ruleEvaluation = evaluateRuleTurn(input.rulePack, {
      turn: nextTurn,
      raceId: characters[0]?.raceId ?? null,
      currentValues: recovered.currentValues,
      equippedItems: input.equippedItems,
      proposals: allProposals,
    });

    ruleTruthBlock = formatRuleTruthBlock(ruleEvaluation, actionVerdict);
    finalStatusSnapshot = buildRuleMessageSnapshot(ruleEvaluation, {
      ...(actionVerdict && !actionVerdict.allowed ? { blockedReason: actionVerdict.message } : {}),
      now: Date.now(),
    });
    ruleSettlement = {
      turn: ruleEvaluation.turn,
      baseValues: ruleEvaluation.baseValues,
      effectiveValues: ruleEvaluation.effectiveValues,
      decayChanges: ruleEvaluation.decayChanges,
      cycles: ruleEvaluation.cycles,
      conflictResolution: ruleEvaluation.conflictResolution,
      formulaTraces: ruleEvaluation.formulaTraces,
      ...(structuredIntent ? { actionIntent: structuredIntent } : {}),
      ...(actionVerdict ? { actionVerdict } : {}),
      issues: ruleEvaluation.issues,
    };
  }

  // ==================== 阶段 B：导演选人（群聊可选） ====================
  let selectedCharacters = [...candidateCharacters];
  let stageDirection: string | undefined;

  if (isNarrative && cfg.enableDirector && session.isGroup && candidateCharacters.length > 1) {
    input.onStageChange?.('director');
    const recentSnippet = historyMessages
      .slice(-4)
      .map((m) => getMessageActiveContent(m).slice(0, 80))
      .join(' | ');
    const directorMsgs = buildDirectorMessages({
      characters: candidateCharacters,
      userInput: effectiveUserText,
      recentSnippet,
    });
    const dirResult = await callStageLlm({
      gateway: input.gateway,
      preferredSlot: 'director',
      fallbackSlot: session.activeRouteSlot,
      routes: input.modelRoutes,
      providers: input.providers,
      messages: directorMsgs,
      signal: input.signal,
      allowStream: false,
      jsonMode: true,
    });
    usageEntries.push(toUsageEntry(dirResult, 'chat'));
    const decision = parseDirectorOutput(
      dirResult.text,
      candidateCharacters.map((c) => c.id),
    );
    const chosenSet = new Set(decision.speakerIds);
    selectedCharacters = candidateCharacters.filter((c) => chosenSet.has(c.id));
    stageDirection = decision.stageDirection;
    agentLogs.push({
      agent: 'director',
      inputSummary: `候选=${candidateCharacters.map((c) => c.name).join('、')}`,
      outputSummary: `出场=${selectedCharacters.map((c) => c.name).join('、')}${stageDirection ? ` | ${stageDirection}` : ''}`,
      latencyMs: dirResult.latencyMs,
    });
  }

  // 轻聊状态栏提取协议（仅轻聊模式且绑定了启用的 UI 模板时追加）
  const quickStatusBlock =
    !isNarrative && input.uiTemplate ? buildQuickStatusPromptBlock(input.uiTemplate) : null;
  const sharedDynamicBlocks: PromptBlock[] = [
    ...(ruleTruthBlock ? [ruleTruthBlock] : []),
    ...(quickStatusBlock ? [quickStatusBlock] : []),
  ];

  // ==================== 阶段 C：角色演绎（单角色流式 / 多角色物理隔离并发） ====================
  input.onStageChange?.(isNarrative ? 'characters' : 'quick');
  const activeCharacterIds = characters.map((c) => c.id);
  const generatedMessages: DualTrackGeneratedMessage[] = [];
  let primaryPromptResult: BuildQuickChatPromptResult | null = null;

  if (selectedCharacters.length === 0) {
    // 无角色兜底：走基础单轮对话
    const fallbackPrompt = buildQuickChatPrompt({
      ...(input.persona ? { persona: input.persona } : {}),
      ...(input.presetModules ? { presetModules: input.presetModules } : {}),
      worldbooks: input.worldbooks ?? [],
      worldbookEntries: input.worldbookEntries ?? [],
      boundWorldbookIds: session.worldbookIds,
      regexRules,
      history: historyMessages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: getMessageActiveContent(m),
        })),
      ...(input.userInput !== undefined ? { userInput: input.userInput } : {}),
      sessionId: session.id,
      extraDynamicBlocks: sharedDynamicBlocks,
    });
    primaryPromptResult = fallbackPrompt;
    const res = await callStageLlm({
      gateway: input.gateway,
      preferredSlot: session.activeRouteSlot,
      fallbackSlot: session.activeRouteSlot,
      routes: input.modelRoutes,
      providers: input.providers,
      messages: fallbackPrompt.messages,
      signal: input.signal,
      allowStream: true,
      onDelta: (d) => input.onDelta?.({ ...d, speakerCharacterId: null }),
    });
    usageEntries.push(toUsageEntry(res, 'chat'));
    const cleanedText = applyRegexPipeline(res.text, regexRules, {
      stage: 'output',
      activeCharacterIds,
      sessionId: session.id,
    }).text;
    generatedMessages.push({
      speakerCharacterId: null,
      content: cleanedText,
      ...(res.reasoning ? { reasoning: res.reasoning } : {}),
      modelId: res.modelId,
      visibility: userVisibility,
      statusSnapshot: finalStatusSnapshot,
    });
  } else {
    const isParallel = selectedCharacters.length > 1;
    const prevSnapshot = findLastSnapshot(historyMessages);
    const prevQuickTurn = readSnapshotMeta(prevSnapshot)?.turn ?? 0;

    // 预先为每个角色独立做物理级视角投影（保障零跨角色上下文污染）
    const projectedJobs = selectedCharacters.map((char) => {
      const prompt = projectPromptForCharacter({
        targetCharacter: char,
        allCharacters: characters,
        historyMessages,
        allMemories: memories,
        enablePrivateMemory: enablePrivateIsolation,
        isGroup: session.isGroup,
        ...(input.persona ? { persona: input.persona } : {}),
        ...(input.presetModules ? { presetModules: input.presetModules } : {}),
        worldbooks: input.worldbooks ?? [],
        worldbookEntries: input.worldbookEntries ?? [],
        boundWorldbookIds: session.worldbookIds,
        regexRules,
        ...(input.userInput !== undefined ? { userInput: input.userInput } : {}),
        userInputVisibility: userVisibility,
        ...(stageDirection ? { stageDirection } : {}),
        sessionId: session.id,
        extraDynamicBlocks: sharedDynamicBlocks,
      });
      characterPromptMap[char.id] = prompt;
      return { char, prompt };
    });

    primaryPromptResult = projectedJobs[0]!.prompt;

    const settled = await Promise.allSettled(
      projectedJobs.map(async ({ char, prompt }) => {
        const llmRes = await callStageLlm({
          gateway: input.gateway,
          preferredSlot: session.activeRouteSlot,
          fallbackSlot: session.activeRouteSlot,
          routes: input.modelRoutes,
          providers: input.providers,
          messages: prompt.messages,
          signal: input.signal,
          allowStream: !isParallel,
          onDelta: (d) => input.onDelta?.({ ...d, speakerCharacterId: char.id }),
        });
        const cleaned = applyRegexPipeline(llmRes.text, regexRules, {
          stage: 'output',
          activeCharacterIds,
          sessionId: session.id,
        }).text;
        return { char, llmRes, cleaned };
      }),
    );

    // 严格取消保障：只要信号已中止或任意子任务因取消拒绝，整体立刻抛 LlmAbortedError
    if (
      input.signal.aborted ||
      settled.some((r) => r.status === 'rejected' && r.reason instanceof LlmAbortedError)
    ) {
      throw new LlmAbortedError();
    }

    const errors: string[] = [];
    for (let i = 0; i < settled.length; i += 1) {
      const outcome = settled[i]!;
      const char = projectedJobs[i]!.char;
      if (outcome.status === 'rejected') {
        const errMsg =
          outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
        errors.push(`${char.name}: ${errMsg}`);
        agentLogs.push({
          agent: `character:${char.name}`,
          inputSummary: `msgs=${projectedJobs[i]!.prompt.messages.length}`,
          outputSummary: `调用失败: ${errMsg}`,
          latencyMs: 0,
        });
        continue;
      }

      const { llmRes, cleaned } = outcome.value;
      usageEntries.push(toUsageEntry(llmRes, 'chat'));
      let replyText = cleaned;

      // 轻聊模式下剥离并合并状态栏变量块
      if (!isNarrative && quickStatusBlock) {
        const extracted = extractQuickStatusFromText(
          replyText,
          finalStatusSnapshot ?? prevSnapshot,
          prevQuickTurn + 1,
          Date.now(),
        );
        replyText = extracted.cleanText;
        if (extracted.mergedSnapshot) {
          finalStatusSnapshot = extracted.mergedSnapshot;
        }
      }

      agentLogs.push({
        agent: `character:${char.name}`,
        inputSummary: `msgs=${projectedJobs[i]!.prompt.messages.length}, isolated=${enablePrivateIsolation}`,
        outputSummary: replyText.slice(0, 120),
        latencyMs: llmRes.latencyMs,
      });

      generatedMessages.push({
        speakerCharacterId: char.id,
        content: replyText,
        ...(llmRes.reasoning ? { reasoning: llmRes.reasoning } : {}),
        modelId: llmRes.modelId,
        visibility: userVisibility,
        statusSnapshot: null,
      });
    }

    if (generatedMessages.length === 0) {
      throw new Error(`本回合角色生成全部失败：${errors.join('；')}`);
    }
  }

  // ==================== 阶段 D：独立旁白收束（可选） ====================
  if (isNarrative && cfg.enableNarrator) {
    assertNotAborted(input.signal);
    input.onStageChange?.('narrator');
    const charById = new Map(characters.map((c) => [c.id, c.name]));
    const narratorMsgs = buildNarratorMessages({
      userInput: effectiveUserText,
      characterReplies: generatedMessages.map((m) => ({
        name: m.speakerCharacterId ? (charById.get(m.speakerCharacterId) ?? '角色') : '系统',
        content: m.content,
      })),
      ruleTruthText: ruleTruthBlock?.content,
    });
    const narRes = await callStageLlm({
      gateway: input.gateway,
      preferredSlot: 'narrator',
      fallbackSlot: session.activeRouteSlot,
      routes: input.modelRoutes,
      providers: input.providers,
      messages: narratorMsgs,
      signal: input.signal,
      allowStream: true,
      onDelta: (d) => input.onDelta?.({ ...d, speakerCharacterId: null }),
    });
    usageEntries.push(toUsageEntry(narRes, 'chat'));
    const narClean = applyRegexPipeline(narRes.text, regexRules, {
      stage: 'output',
      activeCharacterIds,
      sessionId: session.id,
    }).text;
    agentLogs.push({
      agent: 'narrator',
      inputSummary: `汇总角色回复=${generatedMessages.length}`,
      outputSummary: narClean.slice(0, 120),
      latencyMs: narRes.latencyMs,
    });
    generatedMessages.push({
      speakerCharacterId: null,
      content: narClean,
      ...(narRes.reasoning ? { reasoning: narRes.reasoning } : {}),
      modelId: narRes.modelId,
      visibility: userVisibility,
      statusSnapshot: null,
    });
  }

  assertNotAborted(input.signal);

  // 将本回合最终权威状态快照统一挂在末尾消息，避免同回合多气泡重复渲染相同状态栏
  if (finalStatusSnapshot && generatedMessages.length > 0) {
    const lastIdx = generatedMessages.length - 1;
    const lastMsg = generatedMessages[lastIdx]!;
    generatedMessages[lastIdx] = {
      ...lastMsg,
      statusSnapshot: finalStatusSnapshot,
    };
  }

  return {
    messagesToAppend: generatedMessages,
    primaryPromptResult: primaryPromptResult!,
    characterPromptMap,
    ruleSettlement,
    agentLogs,
    usageEntries,
    finalStatusSnapshot,
  };
}
