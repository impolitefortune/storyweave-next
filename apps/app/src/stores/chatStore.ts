import {
  LlmAbortedError,
  type BuildQuickChatPromptResult,
  type DualTrackStage,
  type Message,
  type MessageVisibility,
  type TurnTrace,
} from '@storyweave/core';
import { create } from 'zustand';
import {
  collectSubtreeIds,
  planSwitchBranch,
  resolveActivePath,
} from '../features/chat/messageTree';
import { buildSessionQuickPrompt, type SessionQuickPromptPreview } from '../services/chatExecutor';
import { getAppRuntime } from '../services/runtime';
import {
  executeAndPersistDualTrackTurn,
  executeAndPersistRegenerateSwipe,
  persistUserMessageTurn,
  type TurnExecutionSnapshot,
} from '../services/turnRunner';
import { useAppDataStore } from './appDataStore';
import { useNarrativeAssetStore } from './narrativeAssetStore';

interface ChatState {
  activeSessionId: string | null;
  messages: Message[];
  isGenerating: boolean;
  activeStage: DualTrackStage | null;
  streamingText: string;
  streamingReasoning: string;
  streamingSpeakerId: string | null;
  streamingTargetMessageId: string | null;
  lastPromptResult: BuildQuickChatPromptResult | null;
  lastTurnTrace: TurnTrace | null;
  errorBanner: string | null;
  immersiveMode: boolean;
  quickPanelOpen: boolean;
  inspectorOpen: boolean;

  setImmersiveMode: (val: boolean) => void;
  setQuickPanelOpen: (open: boolean) => void;
  setInspectorOpen: (open: boolean) => void;
  clearError: () => void;

  loadSession: (sessionId: string | null) => Promise<void>;
  previewPromptForDraft: (draftInput?: string) => SessionQuickPromptPreview | null;
  sendMessage: (
    rawInput: string,
    options?: { branchFromParentId?: string | null; visibility?: MessageVisibility },
  ) => Promise<void>;
  regenerateSwipe: (assistantMessageId: string) => Promise<void>;
  switchSwipe: (messageId: string, nextIndex: number) => Promise<void>;
  switchBranch: (targetSiblingId: string) => Promise<void>;
  editMessage: (messageId: string, newContent: string, forkNewBranch?: boolean) => Promise<void>;
  deleteMessageSubtree: (messageId: string) => Promise<void>;
  stopGeneration: () => void;
}

function collectExecutionSnapshot(): TurnExecutionSnapshot {
  const data = useAppDataStore.getState();
  const assets = useNarrativeAssetStore.getState();
  return {
    characters: data.characters,
    personas: data.personas,
    providers: data.providers,
    modelRoutes: data.modelRoutes,
    presetModules: data.presetModules,
    worldbooks: data.worldbooks,
    worldbookEntries: data.worldbookEntries,
    regexRules: data.regexRules,
    uiTemplates: assets.uiTemplates,
    rulePacks: assets.rulePacks,
    memories: assets.memories,
  };
}

function makeDeltaHandler(set: (fn: (s: ChatState) => Partial<ChatState>) => void) {
  return (delta: {
    readonly text?: string;
    readonly reasoning?: string;
    readonly speakerCharacterId?: string | null;
  }) => {
    set((s) => ({
      streamingText: delta.text ? s.streamingText + delta.text : s.streamingText,
      streamingReasoning: delta.reasoning
        ? s.streamingReasoning + delta.reasoning
        : s.streamingReasoning,
      streamingSpeakerId:
        delta.speakerCharacterId !== undefined ? delta.speakerCharacterId : s.streamingSpeakerId,
    }));
  };
}

export const useChatStore = create<ChatState>((set, get) => ({
  activeSessionId: null,
  messages: [],
  isGenerating: false,
  activeStage: null,
  streamingText: '',
  streamingReasoning: '',
  streamingSpeakerId: null,
  streamingTargetMessageId: null,
  lastPromptResult: null,
  lastTurnTrace: null,
  errorBanner: null,
  immersiveMode: false,
  quickPanelOpen: false,
  inspectorOpen: false,

  setImmersiveMode: (val) => set({ immersiveMode: val }),
  setQuickPanelOpen: (open) => set({ quickPanelOpen: open }),
  setInspectorOpen: (open) => set({ inspectorOpen: open }),
  clearError: () => set({ errorBanner: null }),

  loadSession: async (sessionId) => {
    if (!sessionId) {
      set({
        activeSessionId: null,
        messages: [],
        lastPromptResult: null,
        lastTurnTrace: null,
        errorBanner: null,
      });
      return;
    }
    const { messages, traces } = await getAppRuntime().storage.transaction(
      ['messages', 'turn_traces'],
      'readonly',
      async (tx) => ({
        messages: await tx.query('messages', (m) => m.sessionId === sessionId),
        traces: await tx.query('turn_traces', (t) => t.sessionId === sessionId),
      }),
    );
    traces.sort((a, b) => b.createdAt - a.createdAt);
    set({
      activeSessionId: sessionId,
      messages,
      lastTurnTrace: traces[0] ?? null,
      errorBanner: null,
    });
  },

  previewPromptForDraft: (draftInput) => {
    const { activeSessionId, messages } = get();
    if (!activeSessionId) return null;
    const data = useAppDataStore.getState();
    const assets = useNarrativeAssetStore.getState();
    const session = data.sessions.find((s) => s.id === activeSessionId);
    if (!session) return null;
    const path = resolveActivePath(messages, session.activeLeafMessageId);
    return buildSessionQuickPrompt(
      session,
      path,
      { ...data, memories: assets.memories },
      draftInput?.trim() ? draftInput : undefined,
    );
  },

  stopGeneration: () => {
    const { activeSessionId } = get();
    if (activeSessionId) {
      void getAppRuntime().turnLock.abortAndWait(activeSessionId);
    }
  },

  sendMessage: async (rawInput, options) => {
    const trimmed = rawInput.trim();
    const { activeSessionId } = get();
    if (!trimmed || !activeSessionId) return;
    const session = useAppDataStore.getState().sessions.find((s) => s.id === activeSessionId);
    if (!session) return;

    const runtime = getAppRuntime();
    if (runtime.turnLock.isRunning(activeSessionId)) return;
    set({ errorBanner: null });

    const lease = runtime.turnLock.acquire(activeSessionId);
    try {
      const basePath =
        options?.branchFromParentId !== undefined
          ? resolveActivePath(get().messages, options.branchFromParentId)
          : resolveActivePath(get().messages, session.activeLeafMessageId);
      const parentId =
        options?.branchFromParentId !== undefined
          ? options.branchFromParentId
          : (basePath[basePath.length - 1]?.id ?? null);
      const visibility: MessageVisibility = options?.visibility ?? { mode: 'public' };

      const { userMsgId } = await persistUserMessageTurn({
        runtime,
        session,
        parentId,
        rawInput: trimmed,
        visibility,
        regexRules: useAppDataStore.getState().regexRules,
      });

      await useAppDataStore.getState().hydrate();
      await get().loadSession(session.id);

      const latestSession =
        useAppDataStore.getState().sessions.find((s) => s.id === session.id) ?? session;

      set({
        isGenerating: true,
        activeStage: latestSession.mode === 'narrative' ? 'rules' : 'quick',
        streamingText: '',
        streamingReasoning: '',
        streamingSpeakerId: latestSession.characterIds[0] ?? null,
        streamingTargetMessageId: null,
      });

      const result = await executeAndPersistDualTrackTurn({
        runtime,
        session: latestSession,
        historyBeforeUser: basePath,
        userMsgId,
        rawUserInput: trimmed,
        visibility,
        snapshot: collectExecutionSnapshot(),
        signal: lease.signal,
        onStageChange: (stage) => set({ activeStage: stage }),
        onDelta: makeDeltaHandler(set),
      });

      set({ lastPromptResult: result.primaryPromptResult });
      await useAppDataStore.getState().hydrate();
      if (get().activeSessionId === session.id) {
        await get().loadSession(session.id);
      }
      // 主回合落盘完成后后台并发检查是否触发增量记忆补录（不阻塞对话、独立于 turnLock）
      runtime.memoryRunner?.scheduleSessionSummary(session.id);
    } catch (err) {
      if (!(err instanceof LlmAbortedError)) {
        set({ errorBanner: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      lease.release();
      set({
        isGenerating: false,
        activeStage: null,
        streamingText: '',
        streamingReasoning: '',
        streamingSpeakerId: null,
        streamingTargetMessageId: null,
      });
    }
  },

  regenerateSwipe: async (assistantMessageId) => {
    const { activeSessionId, messages } = get();
    if (!activeSessionId) return;
    const session = useAppDataStore.getState().sessions.find((s) => s.id === activeSessionId);
    const targetMsg = messages.find((m) => m.id === assistantMessageId);
    if (!session || !targetMsg || targetMsg.role !== 'assistant') return;

    const runtime = getAppRuntime();
    if (runtime.turnLock.isRunning(activeSessionId)) return;
    set({ errorBanner: null });

    const lease = runtime.turnLock.acquire(activeSessionId);
    try {
      const historyBefore = targetMsg.parentId
        ? resolveActivePath(messages, targetMsg.parentId)
        : [];

      set({
        isGenerating: true,
        activeStage: session.mode === 'narrative' ? 'characters' : 'quick',
        streamingText: '',
        streamingReasoning: '',
        streamingSpeakerId: targetMsg.speakerCharacterId,
        streamingTargetMessageId: assistantMessageId,
      });

      const result = await executeAndPersistRegenerateSwipe({
        runtime,
        session,
        targetMsg,
        historyBefore,
        snapshot: collectExecutionSnapshot(),
        signal: lease.signal,
        onDelta: makeDeltaHandler(set),
      });

      set({ lastPromptResult: result.primaryPromptResult });
      await useAppDataStore.getState().hydrate();
      if (get().activeSessionId === session.id) {
        await get().loadSession(session.id);
      }
    } catch (err) {
      if (!(err instanceof LlmAbortedError)) {
        set({ errorBanner: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      lease.release();
      set({
        isGenerating: false,
        activeStage: null,
        streamingText: '',
        streamingReasoning: '',
        streamingSpeakerId: null,
        streamingTargetMessageId: null,
      });
    }
  },

  switchSwipe: async (messageId, nextIndex) => {
    const { activeSessionId, messages } = get();
    const target = messages.find((m) => m.id === messageId);
    if (!activeSessionId || !target || nextIndex < 0 || nextIndex >= target.swipes.length) return;
    await getAppRuntime().storage.transaction(['messages'], 'readwrite', (tx) =>
      tx.put('messages', { ...target, activeSwipeIndex: nextIndex, updatedAt: Date.now() }),
    );
    await get().loadSession(activeSessionId);
  },

  switchBranch: async (targetSiblingId) => {
    const { activeSessionId, messages } = get();
    if (!activeSessionId) return;
    const plan = planSwitchBranch(messages, targetSiblingId);
    if (!plan) return;
    const now = Date.now();
    await getAppRuntime().storage.transaction(['messages', 'sessions'], 'readwrite', async (tx) => {
      if (plan.parentToUpdate) {
        const parent = await tx.get('messages', plan.parentToUpdate.id);
        if (parent) {
          await tx.put('messages', {
            ...parent,
            activeChildId: plan.parentToUpdate.activeChildId,
            updatedAt: now,
          });
        }
      }
      const sess = await tx.get('sessions', activeSessionId);
      if (sess) {
        await tx.put('sessions', {
          ...sess,
          activeLeafMessageId: plan.newActiveLeafId,
          updatedAt: now,
        });
      }
    });
    await useAppDataStore.getState().hydrate();
    await get().loadSession(activeSessionId);
  },

  editMessage: async (messageId, newContent, forkNewBranch = false) => {
    const { activeSessionId, messages } = get();
    const target = messages.find((m) => m.id === messageId);
    const trimmed = newContent.trim();
    if (!activeSessionId || !target || !trimmed) return;
    if (forkNewBranch && target.role === 'user') {
      await get().sendMessage(trimmed, {
        branchFromParentId: target.parentId,
        visibility: target.visibility,
      });
      return;
    }
    const nextSwipes = target.swipes.map((sw, idx) =>
      idx === target.activeSwipeIndex ? { ...sw, content: trimmed } : sw,
    );
    await getAppRuntime().storage.transaction(['messages'], 'readwrite', (tx) =>
      tx.put('messages', { ...target, swipes: nextSwipes, updatedAt: Date.now() }),
    );
    await get().loadSession(activeSessionId);
  },

  deleteMessageSubtree: async (messageId) => {
    const { activeSessionId, messages } = get();
    const target = messages.find((m) => m.id === messageId);
    if (!activeSessionId || !target) return;
    getAppRuntime().memoryRunner?.cancel(activeSessionId);
    const toDelete = collectSubtreeIds(messages, messageId);
    const now = Date.now();
    await getAppRuntime().storage.transaction(['messages', 'sessions'], 'readwrite', async (tx) => {
      for (const id of [...toDelete].reverse()) await tx.delete('messages', id);
      if (target.parentId) {
        const parent = await tx.get('messages', target.parentId);
        if (parent && parent.activeChildId === messageId) {
          await tx.put('messages', { ...parent, activeChildId: null, updatedAt: now });
        }
      }
      const sess = await tx.get('sessions', activeSessionId);
      if (sess && sess.activeLeafMessageId && toDelete.includes(sess.activeLeafMessageId)) {
        await tx.put('sessions', { ...sess, activeLeafMessageId: target.parentId, updatedAt: now });
      }
    });
    await useAppDataStore.getState().hydrate();
    await get().loadSession(activeSessionId);
  },
}));
