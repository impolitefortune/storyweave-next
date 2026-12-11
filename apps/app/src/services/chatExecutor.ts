import {
  applyRegexPipeline,
  buildQuickChatPrompt,
  type AbortSignalLike,
  type BuildQuickChatPromptResult,
  type Character,
  type LlmMessage,
  type LlmResult,
  type Message,
  type ModelRoute,
  type Persona,
  type PresetModule,
  type Provider,
  type RegexRule,
  type Session,
  type Worldbook,
  type WorldbookEntry,
} from '@storyweave/core';
import { getActiveSwipeContent } from '../features/chat/messageTree';
import { createAppLlmGateway, type AppRuntime } from './runtime';

export interface PromptContextSnapshot {
  readonly characters: readonly Character[];
  readonly personas: readonly Persona[];
  readonly presetModules: readonly PresetModule[];
  readonly worldbooks: readonly Worldbook[];
  readonly worldbookEntries: readonly WorldbookEntry[];
  readonly regexRules: readonly RegexRule[];
}

export interface ExecuteTurnInput {
  readonly runtime: AppRuntime;
  readonly session: Session;
  readonly promptMessages: readonly LlmMessage[];
  readonly providers: readonly Provider[];
  readonly modelRoutes: readonly ModelRoute[];
  readonly regexRules: readonly RegexRule[];
  readonly signal: AbortSignalLike;
  readonly onDelta: (delta: { readonly text?: string; readonly reasoning?: string }) => void;
}

export interface ExecuteTurnOutput {
  readonly llmResult: LlmResult;
  readonly finalText: string;
}

/** 根据当前会话与全局数据快照构建轻聊发包上下文 */
export function buildSessionQuickPrompt(
  session: Session,
  historyMessages: readonly Message[],
  snapshot: PromptContextSnapshot,
  userInput?: string,
): BuildQuickChatPromptResult {
  const activeCharacters = session.characterIds
    .map((id) => snapshot.characters.find((c) => c.id === id))
    .filter((c): c is Character => c !== undefined);
  const persona = session.personaId
    ? snapshot.personas.find((p) => p.id === session.personaId)
    : (snapshot.personas.find((p) => p.isDefault) ?? snapshot.personas[0]);
  const presetModules = session.presetId
    ? snapshot.presetModules.filter((m) => m.presetId === session.presetId)
    : undefined;

  const history: LlmMessage[] = historyMessages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: getActiveSwipeContent(m),
    }));

  return buildQuickChatPrompt({
    ...(activeCharacters[0] ? { character: activeCharacters[0] } : {}),
    ...(activeCharacters.length > 1 ? { characters: activeCharacters } : {}),
    ...(persona ? { persona } : {}),
    ...(presetModules && presetModules.length > 0 ? { presetModules } : {}),
    worldbooks: snapshot.worldbooks,
    worldbookEntries: snapshot.worldbookEntries,
    boundWorldbookIds: session.worldbookIds,
    regexRules: snapshot.regexRules,
    history,
    ...(userInput !== undefined ? { userInput } : {}),
    sessionId: session.id,
  });
}

/** 执行单次 LLM 回合调用（自动区分路由槽位与回退服务商、流式/非流式及 output 正则清洗） */
export async function executeSessionLlmTurn(input: ExecuteTurnInput): Promise<ExecuteTurnOutput> {
  const route = input.modelRoutes.find((r) => r.slot === input.session.activeRouteSlot);
  const fallbackProvider = input.providers.find((p) => p.enabled);
  const useStream = route?.params.stream ?? true;

  if (!route && !fallbackProvider) {
    throw new Error('尚未配置可用的模型服务商，请先在「系统设置」或新手引导中配置 API。');
  }

  const gw = createAppLlmGateway(input.runtime, () => ({
    providers: input.providers,
    routes: input.modelRoutes,
  }));

  const req = {
    ...(route
      ? { slot: route.slot }
      : { provider: fallbackProvider!, modelId: fallbackProvider!.defaultModel }),
    messages: input.promptMessages,
    signal: input.signal,
    onDelta: input.onDelta,
  };

  const llmResult = useStream ? await gw.stream(req) : await gw.complete(req);
  const cleaned = applyRegexPipeline(llmResult.text, input.regexRules, {
    stage: 'output',
    activeCharacterIds: input.session.characterIds,
    sessionId: input.session.id,
  });

  return { llmResult, finalText: cleaned.text };
}
