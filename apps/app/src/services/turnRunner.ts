import {
  applyRegexPipeline,
  LlmAbortedError,
  runDualTrackTurn,
  type AbortSignalLike,
  type Character,
  type DualTrackStage,
  type DualTrackTurnResult,
  type Memory,
  type Message,
  type MessageVisibility,
  type ModelRoute,
  type Persona,
  type PresetModule,
  type Provider,
  type RegexRule,
  type RulePack,
  type Session,
  type UiTemplate,
  type WebSearchAdapterConfig,
  type Worldbook,
  type WorldbookEntry,
} from '@storyweave/core';
import { createAppLlmGateway, createEntityId, type AppRuntime } from './runtime';
import { loadWebSearchConfig } from './webSearchConfig';

const MAX_TRACES_PER_SESSION = 20;

export interface TurnExecutionSnapshot {
  readonly characters: readonly Character[];
  readonly personas: readonly Persona[];
  readonly providers: readonly Provider[];
  readonly modelRoutes: readonly ModelRoute[];
  readonly presetModules: readonly PresetModule[];
  readonly worldbooks: readonly Worldbook[];
  readonly worldbookEntries: readonly WorldbookEntry[];
  readonly regexRules: readonly RegexRule[];
  readonly uiTemplates: readonly UiTemplate[];
  readonly rulePacks: readonly RulePack[];
  readonly memories: readonly Memory[];
}

export interface PersistUserMessageInput {
  readonly runtime: AppRuntime;
  readonly session: Session;
  readonly parentId: string | null;
  readonly rawInput: string;
  readonly visibility: MessageVisibility;
  readonly regexRules: readonly RegexRule[];
}

/** 原子落库用户输入消息（含 input 阶段正则清洗与可见性标记） */
export async function persistUserMessageTurn(input: PersistUserMessageInput): Promise<{
  readonly userMsgId: string;
  readonly processedContent: string;
}> {
  const now = Date.now();
  const userMsgId = createEntityId('msg');
  const processedContent =
    applyRegexPipeline(input.rawInput, input.regexRules, {
      stage: 'input',
      activeCharacterIds: input.session.characterIds,
      sessionId: input.session.id,
    }).text || input.rawInput;

  await input.runtime.storage.transaction(['messages', 'sessions'], 'readwrite', async (tx) => {
    await tx.put('messages', {
      id: userMsgId,
      sessionId: input.session.id,
      parentId: input.parentId,
      activeChildId: null,
      role: 'user',
      speakerCharacterId: null,
      swipes: [{ content: processedContent, createdAt: now }],
      activeSwipeIndex: 0,
      visibility: input.visibility,
      statusSnapshot: null,
      debugTraceId: null,
      createdAt: now,
      updatedAt: now,
    });
    if (input.parentId) {
      const parent = await tx.get('messages', input.parentId);
      if (parent) {
        await tx.put('messages', { ...parent, activeChildId: userMsgId, updatedAt: now });
      }
    }
    const latestSession = await tx.get('sessions', input.session.id);
    await tx.put('sessions', {
      ...(latestSession ?? input.session),
      activeLeafMessageId: userMsgId,
      updatedAt: now,
    });
  });

  return { userMsgId, processedContent };
}

export interface ExecuteDualTrackTurnInput {
  readonly runtime: AppRuntime;
  readonly session: Session;
  readonly historyBeforeUser: readonly Message[];
  readonly userMsgId: string;
  readonly rawUserInput: string;
  readonly visibility: MessageVisibility;
  readonly snapshot: TurnExecutionSnapshot;
  readonly signal: AbortSignalLike;
  readonly webSearchConfig?: WebSearchAdapterConfig;
  readonly defaultDiceSeed?: string | number;
  readonly onStageChange?: (stage: DualTrackStage) => void;
  readonly onDelta?: (delta: {
    readonly text?: string;
    readonly reasoning?: string;
    readonly speakerCharacterId?: string | null;
  }) => void;
}

function resolveTurnAssets(session: Session, snapshot: TurnExecutionSnapshot) {
  const activeCharacters = session.characterIds
    .map((id) => snapshot.characters.find((c) => c.id === id))
    .filter((c): c is Character => c !== undefined);
  const persona = session.personaId
    ? snapshot.personas.find((p) => p.id === session.personaId)
    : (snapshot.personas.find((p) => p.isDefault) ?? snapshot.personas[0]);
  const presetModules = session.presetId
    ? snapshot.presetModules.filter((m) => m.presetId === session.presetId)
    : undefined;
  const rulePack = session.rulePackId
    ? (snapshot.rulePacks.find((r) => r.id === session.rulePackId) ?? null)
    : null;
  const uiTemplate = session.uiTemplateId
    ? (snapshot.uiTemplates.find((t) => t.id === session.uiTemplateId && t.enabled) ?? null)
    : null;
  const sessionMemories = snapshot.memories.filter((m) => m.sessionId === session.id);

  return { activeCharacters, persona, presetModules, rulePack, uiTemplate, sessionMemories };
}

/**
 * 执行双轨回合（轻聊 / 叙事跑团 / 群聊并发隔离）并单事务原子落盘：
 * - 若任意阶段被 Abort，立即抛 LlmAbortedError，绝不写入任何半成品消息或破坏旧状态快照。
 */
export async function executeAndPersistDualTrackTurn(
  input: ExecuteDualTrackTurnInput,
): Promise<DualTrackTurnResult> {
  const { runtime, session, snapshot } = input;
  const assets = resolveTurnAssets(session, snapshot);

  const gateway = createAppLlmGateway(runtime, () => ({
    providers: snapshot.providers,
    routes: snapshot.modelRoutes,
  }));

  const result = await runDualTrackTurn({
    gateway,
    session,
    characters: assets.activeCharacters,
    ...(assets.persona ? { persona: assets.persona } : {}),
    ...(assets.presetModules && assets.presetModules.length > 0
      ? { presetModules: assets.presetModules }
      : {}),
    worldbooks: snapshot.worldbooks,
    worldbookEntries: snapshot.worldbookEntries,
    regexRules: snapshot.regexRules,
    memories: assets.sessionMemories,
    rulePack: assets.rulePack,
    uiTemplate: assets.uiTemplate,
    historyMessages: input.historyBeforeUser,
    userInput: input.rawUserInput,
    userInputVisibility: input.visibility,
    providers: snapshot.providers,
    modelRoutes: snapshot.modelRoutes,
    signal: input.signal,
    httpTransport: runtime.http,
    resolveSecret: (refId) => runtime.secrets.getSecret(refId),
    webSearchConfig: input.webSearchConfig ?? loadWebSearchConfig(),
    ...(input.defaultDiceSeed !== undefined ? { defaultDiceSeed: input.defaultDiceSeed } : {}),
    ...(input.onStageChange ? { onStageChange: input.onStageChange } : {}),
    ...(input.onDelta ? { onDelta: input.onDelta } : {}),
  });

  if (input.signal.aborted) {
    throw new LlmAbortedError();
  }

  const doneAt = Date.now();
  const traceId = createEntityId('trace');

  await runtime.storage.transaction(
    ['messages', 'sessions', 'turn_traces', 'usage_logs'],
    'readwrite',
    async (tx) => {
      let currentParentId = input.userMsgId;
      let lastInsertedId = input.userMsgId;

      for (let i = 0; i < result.messagesToAppend.length; i += 1) {
        const gen = result.messagesToAppend[i]!;
        const msgId = createEntityId('msg');
        const ts = doneAt + i;

        await tx.put('messages', {
          id: msgId,
          sessionId: session.id,
          parentId: currentParentId,
          activeChildId: null,
          role: 'assistant',
          speakerCharacterId: gen.speakerCharacterId,
          swipes: [
            {
              content: gen.content,
              ...(gen.reasoning ? { reasoning: gen.reasoning } : {}),
              modelId: gen.modelId,
              createdAt: ts,
            },
          ],
          activeSwipeIndex: 0,
          visibility: gen.visibility,
          statusSnapshot: gen.statusSnapshot,
          debugTraceId: traceId,
          createdAt: ts,
          updatedAt: ts,
        });

        const parentRow = await tx.get('messages', currentParentId);
        if (parentRow) {
          await tx.put('messages', { ...parentRow, activeChildId: msgId, updatedAt: ts });
        }

        currentParentId = msgId;
        lastInsertedId = msgId;
      }

      const sRow = await tx.get('sessions', session.id);
      if (sRow) {
        await tx.put('sessions', {
          ...sRow,
          activeLeafMessageId: lastInsertedId,
          updatedAt: doneAt,
        });
      }

      await tx.put('turn_traces', {
        id: traceId,
        sessionId: session.id,
        messageId: lastInsertedId,
        requestMessages: result.primaryPromptResult.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        matchedWorldbookEntryIds: result.primaryPromptResult.worldbookHits.map((h) => h.entryId),
        retrievedMemoryHits: result.retrievedMemoryHits,
        toolCalls: result.toolCalls,
        ruleSettlement: result.ruleSettlement,
        agentLogs: result.agentLogs,
        createdAt: doneAt,
      });

      for (let i = 0; i < result.usageEntries.length; i += 1) {
        const u = result.usageEntries[i]!;
        await tx.put('usage_logs', {
          id: createEntityId('usage'),
          sessionId: session.id,
          providerId: u.providerId,
          modelId: u.modelId,
          category: u.category,
          inputTokens: u.inputTokens,
          cachedTokens: u.cachedTokens,
          outputTokens: u.outputTokens,
          latencyMs: u.latencyMs,
          createdAt: doneAt + i,
        });
      }
    },
  );

  await runtime.storage.pruneTurnTraces(session.id, MAX_TRACES_PER_SESSION);
  return result;
}

export interface ExecuteRegenerateInput {
  readonly runtime: AppRuntime;
  readonly session: Session;
  readonly targetMsg: Message;
  readonly historyBefore: readonly Message[];
  readonly snapshot: TurnExecutionSnapshot;
  readonly signal: AbortSignalLike;
  readonly onDelta?: (delta: { readonly text?: string; readonly reasoning?: string }) => void;
}

/** 重生成单条助手回复（保留其原发言角色与私有可见性，不破坏状态快照） */
export async function executeAndPersistRegenerateSwipe(
  input: ExecuteRegenerateInput,
): Promise<DualTrackTurnResult> {
  const { runtime, session, targetMsg, snapshot } = input;
  const assets = resolveTurnAssets(session, snapshot);
  const gateway = createAppLlmGateway(runtime, () => ({
    providers: snapshot.providers,
    routes: snapshot.modelRoutes,
  }));

  const forcedSpeakerIds = targetMsg.speakerCharacterId
    ? [targetMsg.speakerCharacterId]
    : undefined;
  // 重生成单条气泡时关闭额外导演/旁白扩张，避免把单气泡替换成多条消息
  const regenSession: Session = {
    ...session,
    narrativeConfig: {
      ...session.narrativeConfig,
      enableDirector: false,
      enableNarrator: false,
    },
  };

  const result = await runDualTrackTurn({
    gateway,
    session: regenSession,
    characters: assets.activeCharacters,
    ...(assets.persona ? { persona: assets.persona } : {}),
    ...(assets.presetModules && assets.presetModules.length > 0
      ? { presetModules: assets.presetModules }
      : {}),
    worldbooks: snapshot.worldbooks,
    worldbookEntries: snapshot.worldbookEntries,
    regexRules: snapshot.regexRules,
    memories: assets.sessionMemories,
    rulePack: assets.rulePack,
    uiTemplate: assets.uiTemplate,
    historyMessages: input.historyBefore,
    userInputVisibility: targetMsg.visibility,
    ...(forcedSpeakerIds ? { forcedSpeakerIds } : {}),
    providers: snapshot.providers,
    modelRoutes: snapshot.modelRoutes,
    signal: input.signal,
    httpTransport: runtime.http,
    resolveSecret: (refId) => runtime.secrets.getSecret(refId),
    webSearchConfig: loadWebSearchConfig(),
    ...(input.onDelta ? { onDelta: input.onDelta } : {}),
  });

  if (input.signal.aborted) {
    throw new LlmAbortedError();
  }

  const generated = result.messagesToAppend[0];
  if (!generated) return result;

  const doneAt = Date.now();
  const traceId = createEntityId('trace');

  await runtime.storage.transaction(
    ['messages', 'turn_traces', 'usage_logs'],
    'readwrite',
    async (tx) => {
      const latest = await tx.get('messages', targetMsg.id);
      if (!latest) return;
      const nextSwipes = [
        ...latest.swipes,
        {
          content: generated.content,
          ...(generated.reasoning ? { reasoning: generated.reasoning } : {}),
          modelId: generated.modelId,
          createdAt: doneAt,
        },
      ];
      await tx.put('messages', {
        ...latest,
        swipes: nextSwipes,
        activeSwipeIndex: nextSwipes.length - 1,
        statusSnapshot: generated.statusSnapshot ?? latest.statusSnapshot,
        debugTraceId: traceId,
        updatedAt: doneAt,
      });

      await tx.put('turn_traces', {
        id: traceId,
        sessionId: session.id,
        messageId: targetMsg.id,
        requestMessages: result.primaryPromptResult.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        matchedWorldbookEntryIds: result.primaryPromptResult.worldbookHits.map((h) => h.entryId),
        retrievedMemoryHits: result.retrievedMemoryHits,
        toolCalls: result.toolCalls,
        ruleSettlement: result.ruleSettlement,
        agentLogs: result.agentLogs,
        createdAt: doneAt,
      });

      for (const u of result.usageEntries) {
        await tx.put('usage_logs', {
          id: createEntityId('usage'),
          sessionId: session.id,
          providerId: u.providerId,
          modelId: u.modelId,
          category: u.category,
          inputTokens: u.inputTokens,
          cachedTokens: u.cachedTokens,
          outputTokens: u.outputTokens,
          latencyMs: u.latencyMs,
          createdAt: doneAt,
        });
      }
    },
  );

  await runtime.storage.pruneTurnTraces(session.id, MAX_TRACES_PER_SESSION);
  return result;
}
