import type { LlmGateway } from '../llm/gateway.js';
import type { PromptBlock } from '../llm/messages.js';
import {
  LlmAbortedError,
  type LlmHttpTransport,
  type LlmMessage,
  type LlmResult,
  type SecretResolver,
} from '../llm/types.js';
import {
  prepareLayeredMemoryContext,
  type LayeredMemoryContextResult,
  type RetrievedMemoryHit,
} from '../memory/memoryRetriever.js';
import { buildRpToolRegistry, resolveToolConfig, runLlmWithToolLoop } from '../tools/toolLoop.js';
import {
  arbitrateAction,
  type ActionArbitrationContext,
  type ActionIntent,
  type ActionVerdict,
} from '../rules/actionArbiter.js';
import type { StateChangeProposal } from '../rules/conflictArbiter.js';
import type { EquippedItemInput } from '../rules/equipmentEngine.js';
import { evaluateRuleTurn } from '../rules/ruleEvaluator.js';
import type { WebSearchAdapterConfig } from '../tools/toolTypes.js';
import type {
  AbortSignalLike,
  Character,
  Memory,
  Message,
  ModelRoute,
  ModelRouteSlot,
  Persona,
  Provider,
  RulePack,
  Session,
  TurnTrace,
  TurnTraceMemoryHit,
  TurnTraceToolCall,
  UsageCategory,
} from '../types/index.js';
import {
  formatRuleTruthBlock,
  recoverPreviousRuleState,
  resolveStageCallTarget,
} from './narrativeStages.js';
import {
  buildRuleAgentMessages,
  buildRuleMessageSnapshot,
  parseRuleAgentOutput,
} from './statusExtraction.js';

export interface StageUsageEntry {
  readonly providerId: string;
  readonly modelId: string;
  readonly category: UsageCategory;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
}

export function toStageUsageEntry(result: LlmResult, category: UsageCategory): StageUsageEntry {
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

export function toTraceMemoryHit(hit: RetrievedMemoryHit): TurnTraceMemoryHit {
  return {
    memoryId: hit.memory.id,
    kind: hit.memory.kind,
    score: hit.score,
    matchedTerms: hit.matchedTerms,
    excerpt: hit.excerpt,
    ownerCharacterId: hit.memory.ownerCharacterId,
  };
}

/** 合并并按 memoryId 去重多角色回合中召回的记忆溯源记录（取较高得分） */
export function mergeTraceMemoryHits(
  existing: readonly TurnTraceMemoryHit[],
  incoming: readonly RetrievedMemoryHit[],
): TurnTraceMemoryHit[] {
  const byId = new Map<string, TurnTraceMemoryHit>();
  for (const item of existing) {
    byId.set(item.memoryId, item);
  }
  for (const hit of incoming) {
    const converted = toTraceMemoryHit(hit);
    const prev = byId.get(converted.memoryId);
    if (!prev || converted.score > prev.score) {
      byId.set(converted.memoryId, converted);
    }
  }
  return [...byId.values()].sort((a, b) => b.score - a.score);
}

/** 为指定观察者视角构造分层记忆上下文与动态召回块 */
export function buildLayeredMemoryForViewer(input: {
  readonly session: Session;
  readonly historyMessages: readonly Message[];
  readonly memories: readonly Memory[];
  readonly userInput?: string;
  readonly viewerCharacterId: string | null;
  readonly enablePrivateMemory: boolean;
}): {
  readonly layered: LayeredMemoryContextResult;
  readonly dynamicBlocks: PromptBlock[];
} {
  const layered = prepareLayeredMemoryContext({
    historyMessages: input.historyMessages,
    allMemories: input.memories,
    ...(input.userInput !== undefined ? { userInput: input.userInput } : {}),
    config: input.session.memoryConfig,
    viewerCharacterId: input.viewerCharacterId,
    enablePrivateMemory: input.enablePrivateMemory,
  });

  return {
    layered,
    dynamicBlocks: layered.dynamicMemoryBlock ? [layered.dynamicMemoryBlock] : [],
  };
}

export interface CallStageLlmInput {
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
}

/** 单次无工具 LLM 调用（用于规则提取、导演、旁白等确定性子阶段） */
export async function callStageLlm(input: CallStageLlmInput): Promise<LlmResult> {
  if (input.signal.aborted) throw new LlmAbortedError();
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
  if (input.signal.aborted) throw new LlmAbortedError();
  return result;
}

export interface CallCharacterWithToolsInput {
  readonly gateway: LlmGateway;
  readonly session: Session;
  readonly characters: readonly Character[];
  readonly persona?: Persona;
  readonly historyMessages: readonly Message[];
  readonly viewerCharacterId: string | null;
  readonly enablePrivateMemory: boolean;
  readonly routes: readonly ModelRoute[];
  readonly providers: readonly Provider[];
  readonly messages: readonly LlmMessage[];
  readonly signal: AbortSignalLike;
  readonly allowStream: boolean;
  readonly webSearchConfig?: WebSearchAdapterConfig;
  readonly httpTransport?: LlmHttpTransport;
  readonly resolveSecret?: SecretResolver;
  readonly defaultDiceSeed?: string | number;
  readonly onToolExecuting?: (toolName: string, callId: string) => void;
  readonly onDelta?: (delta: { readonly text?: string; readonly reasoning?: string }) => void;
}

/** 角色/轻聊主生成调用（按会话配置自动挂载物理隔离 RP 工具集并执行带超时/取消的 FC 循环） */
export async function callCharacterStageWithTools(input: CallCharacterWithToolsInput): Promise<{
  readonly finalResult: LlmResult;
  readonly usageEntries: StageUsageEntry[];
  readonly toolTraces: TurnTraceToolCall[];
}> {
  if (input.signal.aborted) throw new LlmAbortedError();

  const target = resolveStageCallTarget(
    input.session.activeRouteSlot,
    input.session.activeRouteSlot,
    input.routes,
    input.providers,
    input.allowStream,
  );

  const toolCfg = resolveToolConfig(input.session.toolConfig);
  const tools = buildRpToolRegistry({
    config: toolCfg,
    historyMessages: input.historyMessages,
    characters: input.characters,
    ...(input.persona?.name ? { userName: input.persona.name } : {}),
    viewerCharacterId: input.viewerCharacterId,
    enablePrivateMemory: input.enablePrivateMemory,
    ...(input.webSearchConfig ? { webSearchConfig: input.webSearchConfig } : {}),
    ...(input.httpTransport ? { httpTransport: input.httpTransport } : {}),
    ...(input.resolveSecret ? { resolveSecret: input.resolveSecret } : {}),
    ...(input.defaultDiceSeed !== undefined ? { defaultDiceSeed: input.defaultDiceSeed } : {}),
  });

  const loopResult = await runLlmWithToolLoop({
    gateway: input.gateway,
    target,
    messages: input.messages,
    tools,
    signal: input.signal,
    maxRounds: toolCfg.maxRounds,
    toolTimeoutMs: toolCfg.toolTimeoutMs,
    ...(input.onToolExecuting ? { onToolExecuting: input.onToolExecuting } : {}),
    ...(input.onDelta
      ? {
          onDelta: (d) => {
            if (d.text || d.reasoning) {
              input.onDelta?.({
                ...(d.text ? { text: d.text } : {}),
                ...(d.reasoning ? { reasoning: d.reasoning } : {}),
              });
            }
          },
        }
      : {}),
  });

  return {
    finalResult: loopResult.finalResult,
    usageEntries: loopResult.allResults.map((r) => toStageUsageEntry(r, 'chat')),
    toolTraces: loopResult.toolTraces,
  };
}

/** 叙事模式阶段 A：执行规则代理提案抽取、行动硬规则裁决与确定性规则引擎结算 */
export async function executeRuleSettlementStage(input: {
  readonly gateway: LlmGateway;
  readonly session: Session;
  readonly rulePack: RulePack;
  readonly primaryCharacter?: Character;
  readonly historyMessages: readonly Message[];
  readonly effectiveUserText: string;
  readonly structuredIntent?: ActionIntent;
  readonly manualProposals?: readonly StateChangeProposal[];
  readonly actionContext?: ActionArbitrationContext;
  readonly equippedItems?: readonly EquippedItemInput[];
  readonly skipRuleAgentLlm?: boolean;
  readonly modelRoutes: readonly ModelRoute[];
  readonly providers: readonly Provider[];
  readonly signal: AbortSignalLike;
}): Promise<{
  readonly ruleTruthBlock: PromptBlock;
  readonly finalStatusSnapshot: Record<string, unknown>;
  readonly ruleSettlement: Record<string, unknown>;
  readonly usageEntries: StageUsageEntry[];
  readonly agentLogs: TurnTrace['agentLogs'];
}> {
  const usageEntries: StageUsageEntry[] = [];
  const agentLogs: TurnTrace['agentLogs'] = [];
  const recovered = recoverPreviousRuleState(
    input.historyMessages,
    input.rulePack,
    input.primaryCharacter,
  );
  const nextTurn = recovered.previousTurn + 1;

  let structuredIntent = input.structuredIntent;
  const allProposals: StateChangeProposal[] = [...(input.manualProposals ?? [])];

  if (!input.skipRuleAgentLlm && input.effectiveUserText.trim()) {
    const ruleMsgs = buildRuleAgentMessages({
      rulePack: input.rulePack,
      currentValues: recovered.currentValues,
      userInput: input.effectiveUserText,
      locationIds: input.actionContext?.locations?.map((l) => l.id),
    });
    const startedAt = Date.now();
    const ruleLlm = await callStageLlm({
      gateway: input.gateway,
      preferredSlot: 'rule_arbiter',
      fallbackSlot: input.session.activeRouteSlot,
      routes: input.modelRoutes,
      providers: input.providers,
      messages: ruleMsgs,
      signal: input.signal,
      allowStream: false,
      jsonMode: true,
    });
    usageEntries.push(toStageUsageEntry(ruleLlm, 'rule_agent'));
    const parsed = parseRuleAgentOutput(ruleLlm.text, Date.now());
    if (!structuredIntent && parsed.actionIntent) {
      structuredIntent = parsed.actionIntent;
    }
    allProposals.push(...parsed.proposals);
    agentLogs.push({
      agent: 'rule_arbiter',
      inputSummary: input.effectiveUserText.slice(0, 120),
      outputSummary: parsed.valid
        ? `结构化意图=${parsed.actionIntent?.type ?? 'none'}, 提案数=${parsed.proposals.length}`
        : `JSON解析降级，原文=${ruleLlm.text.slice(0, 100)}`,
      latencyMs: ruleLlm.latencyMs || Date.now() - startedAt,
    });
  }

  let actionVerdict: ActionVerdict | undefined;
  if (input.actionContext && (structuredIntent || input.effectiveUserText.trim())) {
    actionVerdict = arbitrateAction(
      structuredIntent ?? input.effectiveUserText,
      input.actionContext,
    );
  }

  const ruleEvaluation = evaluateRuleTurn(input.rulePack, {
    turn: nextTurn,
    raceId: input.primaryCharacter?.raceId ?? null,
    currentValues: recovered.currentValues,
    equippedItems: input.equippedItems,
    proposals: allProposals,
  });

  return {
    ruleTruthBlock: formatRuleTruthBlock(ruleEvaluation, actionVerdict),
    finalStatusSnapshot: buildRuleMessageSnapshot(ruleEvaluation, {
      ...(actionVerdict && !actionVerdict.allowed ? { blockedReason: actionVerdict.message } : {}),
      now: Date.now(),
    }),
    ruleSettlement: {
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
    },
    usageEntries,
    agentLogs,
  };
}
