import type { DualTrackStage, MessageVisibility } from '@storyweave/core';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  GitBranch,
  MessageSquarePlus,
  Send,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppDataStore } from '../../stores/appDataStore';
import { useChatStore } from '../../stores/chatStore';
import { useNarrativeAssetStore } from '../../stores/narrativeAssetStore';
import { ChatMessageItem } from './ChatMessageItem';
import { ContextInspectorSheet } from './ContextInspectorSheet';
import { GroupTurnToolbar } from './GroupTurnToolbar';
import { getSiblingBranches, resolveActivePath } from './messageTree';
import { QuickPanelSheet } from './QuickPanelSheet';

const STAGE_LABEL: Record<DualTrackStage, string> = {
  rules: '确定性规则结算中…',
  director: '导演选人调度中…',
  characters: '多角色视角推演中…',
  narrator: '独立旁白收束中…',
  quick: '正在生成…',
  tools: '正在调用 RP 工具…',
};

interface ChatPageProps {
  readonly onOpenOnboarding: () => void;
}

export function ChatPage({ onOpenOnboarding }: ChatPageProps) {
  const {
    hydrated,
    sessions,
    characters,
    personas,
    regexRules,
    createSessionForCharacter,
    createDemoCharacterAndSession,
    deleteSession,
    importCharacterFile,
  } = useAppDataStore();

  const {
    activeSessionId,
    messages,
    isGenerating,
    activeStage,
    streamingText,
    streamingReasoning,
    streamingSpeakerId,
    streamingTargetMessageId,
    errorBanner,
    clearError,
    setQuickPanelOpen,
    loadSession,
    sendMessage,
    regenerateSwipe,
    switchSwipe,
    switchBranch,
    editMessage,
    deleteMessageSubtree,
    stopGeneration,
  } = useChatStore();
  const uiTemplates = useNarrativeAssetStore((s) => s.uiTemplates);

  const [draft, setDraft] = useState('');
  const [forkFromId, setForkFromId] = useState<string | null>(null);
  const [sendVisibility, setSendVisibility] = useState<MessageVisibility>({ mode: 'public' });
  const scrollParentRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // 切换会话时重置私密发送目标
  useEffect(() => {
    setSendVisibility({ mode: 'public' });
  }, [activeSessionId]);

  // 自动选中最近会话
  useEffect(() => {
    if (!hydrated) return;
    if (activeSessionId && sessions.some((s) => s.id === activeSessionId)) return;
    const latest = sessions[0]?.id ?? null;
    void loadSession(latest);
  }, [hydrated, sessions, activeSessionId, loadSession]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  const activePath = useMemo(
    () => resolveActivePath(messages, activeSession?.activeLeafMessageId),
    [messages, activeSession?.activeLeafMessageId],
  );

  const showPendingStreamBubble = isGenerating && streamingTargetMessageId === null;
  const totalVirtualCount = activePath.length + (showPendingStreamBubble ? 1 : 0);

  const virtualizer = useVirtualizer({
    count: totalVirtualCount,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 136,
    overscan: 6,
  });

  // 消息数量增加或流式输出时平滑保持在可视底部
  useEffect(() => {
    const el = scrollParentRef.current;
    if (!el || totalVirtualCount === 0) return;
    el.scrollTop = el.scrollHeight;
  }, [totalVirtualCount, streamingText]);

  const sessionMembers = useMemo(
    () =>
      activeSession
        ? activeSession.characterIds
            .map((id) => characters.find((c) => c.id === id))
            .filter((c): c is NonNullable<typeof c> => c !== undefined)
        : [],
    [activeSession, characters],
  );
  const primaryChar = sessionMembers[0];
  const boundTemplate = useMemo(
    () =>
      activeSession?.uiTemplateId
        ? (uiTemplates.find((t) => t.id === activeSession.uiTemplateId && t.enabled) ?? null)
        : null,
    [activeSession?.uiTemplateId, uiTemplates],
  );
  const activePersona = activeSession?.personaId
    ? personas.find((p) => p.id === activeSession.personaId)
    : (personas.find((p) => p.isDefault) ?? personas[0]);

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || isGenerating) return;
    const parentOverride = forkFromId;
    const visibility = sendVisibility;
    setDraft('');
    setForkFromId(null);
    await sendMessage(text, {
      ...(parentOverride !== null ? { branchFromParentId: parentOverride } : {}),
      visibility,
    });
  };

  if (!activeSession) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-8">
        <section className="sw-card flex w-full max-w-lg flex-col items-center gap-3 p-6 text-center">
          <Sparkles className="h-7 w-7" style={{ color: 'var(--sw-primary)' }} />
          <h1 className="text-lg font-semibold">欢迎来到 StoryWeave Next</h1>
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            兼容社区 CharaV2/V3 角色卡与世界书，支持多分支对话树、Swipe 重生成、实时上下文透视与
            Prompt Cache 优化。
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const sess =
                  characters.length > 0
                    ? await createSessionForCharacter(characters[0]!.id)
                    : await createDemoCharacterAndSession();
                await loadSession(sess.id);
              }}
              className="sw-control flex items-center gap-1.5 px-4 py-2 text-xs font-medium"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              {characters.length > 0 ? `与 ${characters[0]!.name} 开始对话` : '体验原创演示角色'}
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs"
              style={{
                backgroundColor: 'var(--sw-surface)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <Upload className="h-3.5 w-3.5" />
              导入 PNG/JSON 角色卡
            </button>
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="sw-control px-3 py-2 text-xs"
              style={{ color: 'var(--sw-primary)' }}
            >
              30 秒向导
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".png,.json,image/png,application/json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                const res = await importCharacterFile(f);
                const sess = await createSessionForCharacter(res.character.id);
                await loadSession(sess.id);
              }
              e.target.value = '';
            }}
          />
        </section>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* 会话切换栏 */}
      <div className="flex shrink-0 items-center gap-2">
        <select
          aria-label="切换对话会话"
          value={activeSession.id}
          onChange={(e) => void loadSession(e.target.value)}
          className="sw-control min-w-0 flex-1 truncate px-2.5 py-1.5 text-xs outline-none"
          style={{
            backgroundColor: 'var(--sw-surface-high)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        >
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>

        {primaryChar && (
          <button
            type="button"
            title="开启同角色新会话"
            onClick={async () => {
              const next = await createSessionForCharacter(primaryChar.id);
              await loadSession(next.id);
            }}
            className="sw-control flex h-8 items-center gap-1 px-2.5 text-xs"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            新对话
          </button>
        )}
        <button
          type="button"
          aria-label="删除当前会话"
          onClick={() => void deleteSession(activeSession.id)}
          className="sw-control flex h-8 w-8 items-center justify-center"
          style={{ backgroundColor: 'var(--sw-surface-high)', color: 'var(--sw-error)' }}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {errorBanner && (
        <div
          className="sw-control flex shrink-0 items-center justify-between gap-2 px-3 py-2 text-xs"
          style={{
            backgroundColor: 'var(--sw-surface-high)',
            color: 'var(--sw-error)',
            border: 'var(--sw-border-width) solid var(--sw-error)',
          }}
        >
          <span className="break-all">{errorBanner}</span>
          <button type="button" onClick={clearError} aria-label="关闭错误提示">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 虚拟滚动消息区 */}
      <div
        ref={scrollParentRef}
        className="min-h-0 flex-1 overflow-y-auto pr-1"
        data-testid="chat-message-list"
      >
        <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
          {virtualizer.getVirtualItems().map((vItem) => {
            const isPendingBubble = showPendingStreamBubble && vItem.index === activePath.length;
            return (
              <div
                key={vItem.key}
                data-index={vItem.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full"
                style={{ transform: `translateY(${vItem.start}px)` }}
              >
                {isPendingBubble ? (
                  <article className="flex flex-col items-start gap-1.5 py-2">
                    <div className="px-1 text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                      {(streamingSpeakerId
                        ? characters.find((c) => c.id === streamingSpeakerId)?.name
                        : activeStage === 'narrator'
                          ? '旁白'
                          : primaryChar?.name) ?? '角色'}{' '}
                      · {activeStage ? STAGE_LABEL[activeStage] : '正在生成…'}
                    </div>
                    <div className="sw-card max-w-[92%] px-4 py-3 text-sm sm:max-w-[85%]">
                      {streamingReasoning && (
                        <div
                          className="sw-control mb-2 p-2 text-xs whitespace-pre-wrap"
                          style={{
                            backgroundColor: 'var(--sw-surface-low)',
                            color: 'var(--sw-text-muted)',
                          }}
                        >
                          {streamingReasoning}
                        </div>
                      )}
                      <div className="whitespace-pre-wrap">{streamingText || '正在连接模型…'}</div>
                    </div>
                  </article>
                ) : (
                  (() => {
                    const msg = activePath[vItem.index];
                    if (!msg) return null;
                    const speakerName =
                      msg.role === 'user'
                        ? (activePersona?.name ?? '你')
                        : msg.speakerCharacterId === null && activeSession.mode === 'narrative'
                          ? '旁白'
                          : (characters.find((c) => c.id === msg.speakerCharacterId)?.name ??
                            primaryChar?.name ??
                            '角色');
                    const privateVisibleNames =
                      msg.visibility.mode === 'private'
                        ? msg.visibility.visibleToCharacterIds
                            .map((id) => characters.find((c) => c.id === id)?.name)
                            .filter((n): n is string => Boolean(n))
                        : undefined;
                    return (
                      <ChatMessageItem
                        message={msg}
                        speakerName={speakerName}
                        {...(privateVisibleNames ? { privateVisibleNames } : {})}
                        statusTemplate={boundTemplate}
                        sessionMode={activeSession.mode}
                        siblingInfo={getSiblingBranches(messages, msg.id)}
                        regexRules={regexRules}
                        activeCharacterIds={activeSession.characterIds}
                        isStreamingThis={isGenerating && streamingTargetMessageId === msg.id}
                        streamingText={streamingText}
                        streamingReasoning={streamingReasoning}
                        isAnyGenerating={isGenerating}
                        onSwitchBranch={(id) => void switchBranch(id)}
                        onSwitchSwipe={(id, idx) => void switchSwipe(id, idx)}
                        onRegenerate={(id) => void regenerateSwipe(id)}
                        onEdit={(id, text, fork) => void editMessage(id, text, fork)}
                        onForkAfter={(id) => setForkFromId(id)}
                        onDelete={(id) => void deleteMessageSubtree(id)}
                        onLayoutChange={() => virtualizer.measure()}
                      />
                    );
                  })()
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 底部软键盘自适应输入区 */}
      <div className="shrink-0 space-y-1.5 pt-1">
        <GroupTurnToolbar
          session={activeSession}
          members={sessionMembers}
          visibility={sendVisibility}
          onChangeVisibility={setSendVisibility}
          onOpenQuickPanel={() => setQuickPanelOpen(true)}
        />
        {forkFromId && (
          <div
            className="sw-control flex items-center justify-between px-3 py-1.5 text-xs"
            style={{
              backgroundColor: 'var(--sw-primary-container)',
              color: 'var(--sw-on-primary-container)',
            }}
          >
            <span className="flex items-center gap-1.5">
              <GitBranch className="h-3.5 w-3.5" />
              正在从此历史楼层创建新分支
            </span>
            <button type="button" onClick={() => setForkFromId(null)} aria-label="取消分叉">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div
          className="sw-card flex items-end gap-2 p-2"
          style={{ backgroundColor: 'var(--sw-surface-high)' }}
        >
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="输入你的行动或对白…（Enter 发送，Shift+Enter 换行）"
            className="max-h-36 flex-1 resize-none bg-transparent px-2 py-1 text-sm outline-none"
          />

          {isGenerating ? (
            <button
              type="button"
              aria-label="停止生成"
              onClick={stopGeneration}
              className="sw-control flex h-9 shrink-0 items-center gap-1 px-3 text-xs font-medium text-white"
              style={{ backgroundColor: '#dc2626' }}
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              停止
            </button>
          ) : (
            <button
              type="button"
              aria-label="发送消息"
              disabled={!draft.trim()}
              onClick={() => void handleSend()}
              className="sw-control flex h-9 shrink-0 items-center gap-1 px-3 text-xs font-medium disabled:opacity-40"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            >
              <Send className="h-3.5 w-3.5" />
              发送
            </button>
          )}
        </div>
      </div>

      <QuickPanelSheet session={activeSession} />
      <ContextInspectorSheet draftInput={draft} />
    </div>
  );
}
