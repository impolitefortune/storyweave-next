import { planIncrementalSummaryBatches, resolveMemoryConfig, type Message } from '@storyweave/core';
import { Brain, Layers, Loader2, RefreshCw, Square } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { MemoryJobStatus } from '../../services/memoryJobRunner';
import { getAppRuntime } from '../../services/runtime';
import { useAppDataStore } from '../../stores/appDataStore';
import { useChatStore } from '../../stores/chatStore';
import { useNarrativeAssetStore } from '../../stores/narrativeAssetStore';
import { resolveActivePath } from '../chat/messageTree';
import { MemoryListCard } from './MemoryListCard';
import { MemoryRetrievalTester } from './MemoryRetrievalTester';

type MemoryFilter = 'all' | 'summary' | 'fact' | 'pinned' | 'private';

export function MemoryPage() {
  const { sessions, characters, hydrate } = useAppDataStore();
  const { memories, saveMemory, deleteMemory, hydrateAssets } = useNarrativeAssetStore();
  const activeSessionId = useChatStore((s) => s.activeSessionId);

  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    activeSessionId ?? sessions[0]?.id ?? '',
  );
  const [sessionMessages, setSessionMessages] = useState<Message[]>([]);
  const [filter, setFilter] = useState<MemoryFilter>('all');
  const [jobStatus, setJobStatus] = useState<MemoryJobStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const effectiveSessionId = sessions.some((s) => s.id === selectedSessionId)
    ? selectedSessionId
    : (activeSessionId ?? sessions[0]?.id ?? '');
  const session = sessions.find((s) => s.id === effectiveSessionId) ?? null;

  useEffect(() => {
    if (!effectiveSessionId) {
      setSessionMessages([]);
      return;
    }
    let cancelled = false;
    void getAppRuntime()
      .storage.transaction(['messages'], 'readonly', (tx) =>
        tx.query('messages', (m) => m.sessionId === effectiveSessionId),
      )
      .then((rows) => {
        if (!cancelled) setSessionMessages(rows);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveSessionId, memories.length]);

  useEffect(() => {
    if (!effectiveSessionId) {
      setJobStatus(null);
      return;
    }
    const runner = getAppRuntime().memoryRunner;
    if (!runner) return;
    setJobStatus(runner.getStatus(effectiveSessionId));
    return runner.subscribe((sid, status) => {
      if (sid === effectiveSessionId) setJobStatus(status);
    });
  }, [effectiveSessionId]);

  const sessionMemories = useMemo(
    () =>
      memories
        .filter((m) => m.sessionId === effectiveSessionId)
        .sort(
          (a, b) =>
            Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.createdAt - a.createdAt,
        ),
    [memories, effectiveSessionId],
  );

  const sessionCharacters = useMemo(() => {
    if (!session) return [];
    return session.characterIds
      .map((id) => characters.find((c) => c.id === id))
      .filter((c): c is NonNullable<typeof c> => c !== undefined);
  }, [session, characters]);

  const memConfig = useMemo(() => resolveMemoryConfig(session?.memoryConfig), [session]);

  const summaryPlan = useMemo(() => {
    if (!session) return null;
    const activePath = resolveActivePath(sessionMessages, session.activeLeafMessageId);
    return planIncrementalSummaryBatches({
      historyMessages: activePath,
      existingMemories: sessionMemories,
      config: memConfig,
      enablePrivateMemory: session.isGroup && session.narrativeConfig.enablePrivateMemory,
      forceFlushPartial: true,
    });
  }, [session, sessionMessages, sessionMemories, memConfig]);

  const filteredMemories = useMemo(() => {
    return sessionMemories.filter((m) => {
      if (filter === 'summary') return m.kind === 'summary';
      if (filter === 'fact') return m.kind === 'fact';
      if (filter === 'pinned') return Boolean(m.pinned);
      if (filter === 'private') return m.ownerCharacterId !== null;
      return true;
    });
  }, [sessionMemories, filter]);

  const handleRunBackfill = async () => {
    if (!session) return;
    const runner = getAppRuntime().memoryRunner;
    if (!runner) return;
    setNotice(null);
    try {
      const res = await runner.runSessionSummary(session.id, {
        forceFlushPartial: true,
        autoOnly: false,
      });
      await hydrateAssets();
      await hydrate();
      if (res.aborted) {
        setNotice('已中止本次记忆补录。');
      } else if (res.addedMemories.length === 0) {
        setNotice('当前无滑出滑动窗口的未总结旧楼层（或尚未配置可用模型服务商）。');
      } else {
        setNotice(
          `补录完成：新增 ${res.addedMemories.length} 条记忆（处理 ${res.batchesProcessed} 批次）。`,
        );
      }
    } catch (err) {
      setNotice(`补录失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  if (sessions.length === 0 || !session) {
    return (
      <div
        className="sw-card space-y-2 p-6 text-center text-sm"
        style={{ backgroundColor: 'var(--sw-surface)' }}
      >
        <Brain className="mx-auto h-7 w-7" style={{ color: 'var(--sw-primary)' }} />
        <div className="font-semibold">尚未创建对话会话</div>
        <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
          请先在角色卡库或首页创建会话，分层增量记忆与相关性检索将按会话自动运作。
        </p>
      </div>
    );
  }

  const isRunning = jobStatus?.state === 'running';

  return (
    <div className="space-y-4" data-testid="memory-page">
      <section className="sw-card space-y-3 p-4" style={{ backgroundColor: 'var(--sw-surface)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Brain className="h-5 w-5" style={{ color: 'var(--sw-primary)' }} />
            <div>
              <h1 className="text-base font-semibold">分层增量记忆中心</h1>
              <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
                保留最近 {memConfig.recentWindowSize} 楼原文 + 专用摘要模型并发补录 +
                零污染相关性检索
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={session.id}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              className="sw-control px-2.5 py-1.5 text-xs outline-none"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
              data-testid="memory-session-select"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>

            {isRunning ? (
              <button
                type="button"
                onClick={() => getAppRuntime().memoryRunner?.cancel(session.id)}
                className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs font-medium"
                style={{ backgroundColor: 'var(--sw-error)', color: '#fff' }}
              >
                <Square className="h-3.5 w-3.5" />
                中止补录
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleRunBackfill()}
                className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs font-medium"
                style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
                data-testid="memory-backfill-btn"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                立即补录摘要
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-4">
          <div className="sw-control p-2.5" style={{ backgroundColor: 'var(--sw-surface-high)' }}>
            <div style={{ color: 'var(--sw-text-muted)' }}>主干对话楼层</div>
            <div className="mt-0.5 text-base font-semibold">
              {summaryPlan?.totalDialogueCount ?? 0}
            </div>
          </div>
          <div className="sw-control p-2.5" style={{ backgroundColor: 'var(--sw-surface-high)' }}>
            <div style={{ color: 'var(--sw-text-muted)' }}>近期保留窗口</div>
            <div className="mt-0.5 text-base font-semibold">
              {summaryPlan?.windowMessageCount ?? 0} / {memConfig.recentWindowSize}
            </div>
          </div>
          <div className="sw-control p-2.5" style={{ backgroundColor: 'var(--sw-surface-high)' }}>
            <div style={{ color: 'var(--sw-text-muted)' }}>已归档旧楼层</div>
            <div className="mt-0.5 text-base font-semibold">
              {summaryPlan?.coveredMessageCount ?? 0}
            </div>
          </div>
          <div className="sw-control p-2.5" style={{ backgroundColor: 'var(--sw-surface-high)' }}>
            <div style={{ color: 'var(--sw-text-muted)' }}>待补录旧楼层</div>
            <div
              className="mt-0.5 text-base font-semibold"
              style={{
                color:
                  (summaryPlan?.pendingMessageCount ?? 0) > 0
                    ? 'var(--sw-primary)'
                    : 'var(--sw-text)',
              }}
            >
              {summaryPlan?.pendingMessageCount ?? 0}
            </div>
          </div>
        </div>

        {(isRunning || jobStatus?.errorMessage || notice) && (
          <div
            className="sw-control flex items-center gap-2 px-3 py-2 text-xs"
            style={{ backgroundColor: 'var(--sw-surface-low)' }}
            data-testid="memory-status-banner"
          >
            {isRunning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>
              {isRunning
                ? '正在通过记忆摘要代理并发补录历史楼层（不阻塞正常聊天）…'
                : (jobStatus?.errorMessage ?? notice)}
            </span>
          </div>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-12">
        <section
          className="sw-card space-y-3 p-4 lg:col-span-7"
          style={{ backgroundColor: 'var(--sw-surface)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <Layers className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
              会话记忆库（{filteredMemories.length} / {sessionMemories.length}）
            </div>

            <div className="flex flex-wrap gap-1 text-[11px]">
              {(
                [
                  ['all', '全部'],
                  ['summary', '阶段摘要'],
                  ['fact', '长期事实'],
                  ['pinned', '已钉住'],
                  ['private', '私有'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className="sw-control px-2.5 py-1"
                  style={{
                    backgroundColor:
                      filter === key ? 'var(--sw-primary)' : 'var(--sw-surface-high)',
                    color: filter === key ? 'var(--sw-on-primary)' : 'var(--sw-text)',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredMemories.length === 0 ? (
            <div
              className="sw-control py-10 text-center text-xs"
              style={{ backgroundColor: 'var(--sw-surface-low)', color: 'var(--sw-text-muted)' }}
            >
              当前筛选下暂无记忆条目。可在右侧手动录入，或在对话超过 {memConfig.recentWindowSize}{' '}
              楼后自动/手动补录摘要。
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredMemories.map((mem) => (
                <MemoryListCard
                  key={mem.id}
                  memory={mem}
                  characters={characters}
                  onSave={saveMemory}
                  onDelete={deleteMemory}
                />
              ))}
            </div>
          )}
        </section>

        <div className="lg:col-span-5">
          <MemoryRetrievalTester
            session={session}
            sessionMemories={sessionMemories}
            sessionCharacters={sessionCharacters}
            retrievalTopK={memConfig.retrievalTopK}
            onCreateMemory={saveMemory}
          />
        </div>
      </div>
    </div>
  );
}
