import { callStageLlm, toStageUsageEntry } from '../engine/turnContext.js';
import type { LlmGateway } from '../llm/gateway.js';
import { LlmAbortedError } from '../llm/types.js';
import type { AbortSignalLike, ModelRoute, Provider } from '../types/index.js';
import { parseStudioDraft } from './studioParser.js';
import { buildStudioMessages } from './studioPrompts.js';
import type { StudioIdOptions } from './studioStarters.js';
import type { StudioAssetKind, StudioChatMessage, StudioGenerationResult } from './studioTypes.js';

export interface RunStudioGenerationInput {
  readonly gateway: LlmGateway;
  readonly kind: StudioAssetKind;
  readonly history: readonly StudioChatMessage[];
  readonly userInput: string;
  readonly currentAssetJson?: string | null;
  readonly routes: readonly ModelRoute[];
  readonly providers: readonly Provider[];
  readonly signal: AbortSignalLike;
  readonly allowStream?: boolean;
  readonly onDelta?: (delta: { readonly text?: string; readonly reasoning?: string }) => void;
  readonly idOptions?: StudioIdOptions;
}

/**
 * 执行一轮 AI 创作工坊生成：
 * - 路由优先走专用 `studio` 槽位，留空时回退 `chat_slot_1` 或首个启用服务商；
 * - 全链路遵守 AbortSignal 强取消；
 * - 无论 JSON 校验成功与否，均返回 `usageEntry`（category='studio'）便于精准入账。
 */
export async function runStudioGeneration(
  input: RunStudioGenerationInput,
): Promise<StudioGenerationResult> {
  if (input.signal.aborted) throw new LlmAbortedError();

  const messages = buildStudioMessages({
    kind: input.kind,
    history: input.history,
    userInput: input.userInput,
    currentAssetJson: input.currentAssetJson ?? null,
  });

  const llmResult = await callStageLlm({
    gateway: input.gateway,
    preferredSlot: 'studio',
    fallbackSlot: 'chat_slot_1',
    routes: input.routes,
    providers: input.providers,
    messages,
    signal: input.signal,
    allowStream: input.allowStream ?? true,
    ...(input.onDelta ? { onDelta: input.onDelta } : {}),
  });

  if (input.signal.aborted) throw new LlmAbortedError();

  const parsed = parseStudioDraft(input.kind, llmResult.text, input.idOptions);
  const usageEntry = toStageUsageEntry(llmResult, 'studio');

  return {
    parsed,
    llmResult,
    usageEntry,
  };
}
