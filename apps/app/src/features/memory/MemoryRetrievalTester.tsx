import {
  retrieveRelevantMemories,
  type Character,
  type Memory,
  type Session,
} from '@storyweave/core';
import { BookmarkPlus, Lock, Pin, Search, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { createEntityId } from '../../services/runtime';

interface MemoryRetrievalTesterProps {
  readonly session: Session;
  readonly sessionMemories: readonly Memory[];
  readonly sessionCharacters: readonly Character[];
  readonly retrievalTopK: number;
  readonly onCreateMemory: (memory: Memory) => Promise<void>;
}

export function MemoryRetrievalTester({
  session,
  sessionMemories,
  sessionCharacters,
  retrievalTopK,
  onCreateMemory,
}: MemoryRetrievalTesterProps) {
  const [queryText, setQueryText] = useState('');
  const [viewerId, setViewerId] = useState<string>('public');

  const [newContent, setNewContent] = useState('');
  const [newKeywords, setNewKeywords] = useState('');
  const [newKind, setNewKind] = useState<'fact' | 'summary'>('fact');
  const [newOwner, setNewOwner] = useState<string>('public');
  const [newImportance, setNewImportance] = useState(7);
  const [newPinned, setNewPinned] = useState(false);

  const hits = useMemo(() => {
    if (!queryText.trim()) return [];
    return retrieveRelevantMemories({
      memories: sessionMemories,
      queryText,
      topK: retrievalTopK,
      viewerCharacterId: viewerId === 'public' ? null : viewerId,
      enablePrivateMemory: true,
    });
  }, [queryText, sessionMemories, retrievalTopK, viewerId]);

  const handleCreate = async () => {
    const content = newContent.trim();
    if (!content) return;
    const keywords = newKeywords
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const now = Date.now();
    await onCreateMemory({
      id: createEntityId('mem'),
      sessionId: session.id,
      ownerCharacterId: newOwner === 'public' ? null : newOwner,
      kind: newKind,
      content,
      keywords,
      sourceMessageIds: [],
      importance: Math.max(0, Math.min(10, newImportance)),
      pinned: newPinned,
      createdAt: now,
      updatedAt: now,
    });
    setNewContent('');
    setNewKeywords('');
    setNewPinned(false);
  };

  return (
    <div className="space-y-4">
      {/* 相关性检索调试器 */}
      <section
        className="sw-card space-y-3 p-4 text-xs"
        style={{ backgroundColor: 'var(--sw-surface)' }}
        data-testid="memory-retrieval-tester"
      >
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          <Search className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
          相关性检索调试器
        </div>
        <p style={{ color: 'var(--sw-text-muted)' }}>
          输入当前剧情关键词，实时检验召回排序与私有视角隔离。严格执行零命中拦截（无词面重合时返回 0
          条，绝不凑数填满 Top-{retrievalTopK}）。
        </p>

        <div className="space-y-2">
          <label className="block space-y-1">
            <span style={{ color: 'var(--sw-text-muted)' }}>模拟观察视角</span>
            <select
              value={viewerId}
              onChange={(e) => setViewerId(e.target.value)}
              className="sw-control w-full px-2.5 py-2 text-xs outline-none"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
              data-testid="memory-tester-viewer"
            >
              <option value="public">仅公开记忆（全员可见）</option>
              {sessionCharacters.map((c) => (
                <option key={c.id} value={c.id}>
                  角色视角：{c.name}（公开 + 其私有记忆）
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span style={{ color: 'var(--sw-text-muted)' }}>检索测试文本</span>
            <input
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="输入要测试的剧情短语或关键词…"
              className="sw-control w-full px-2.5 py-2 text-xs outline-none"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
              data-testid="memory-tester-query"
            />
          </label>
        </div>

        <div
          className="sw-control space-y-2 p-3"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
          data-testid="memory-tester-results"
        >
          {!queryText.trim() ? (
            <div style={{ color: 'var(--sw-text-muted)' }}>
              输入查询词后实时展示命中得分与命中词。
            </div>
          ) : hits.length === 0 ? (
            <div className="space-y-1" style={{ color: 'var(--sw-text-muted)' }}>
              <div className="font-semibold" style={{ color: 'var(--sw-text)' }}>
                零命中（返回 0 条）
              </div>
              <div>未检出与查询词重合的可见记忆，已严格阻止无关记忆凑数进入上下文。</div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between font-semibold">
                <span className="flex items-center gap-1">
                  <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
                  命中 {hits.length} / Top-{retrievalTopK}
                </span>
              </div>
              {hits.map((hit) => (
                <div
                  key={hit.memory.id}
                  className="sw-control space-y-1 p-2"
                  style={{ backgroundColor: 'var(--sw-surface)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                    <span className="flex items-center gap-1 font-medium">
                      {hit.memory.ownerCharacterId && <Lock className="h-3 w-3 text-amber-500" />}
                      {hit.memory.kind === 'summary' ? '阶段摘要' : '长期事实'}
                    </span>
                    <span className="font-mono" style={{ color: 'var(--sw-primary)' }}>
                      score {hit.score.toFixed(2)}
                    </span>
                  </div>
                  <div className="text-xs leading-relaxed">{hit.excerpt}</div>
                  <div className="flex flex-wrap gap-1">
                    {hit.matchedTerms.map((term) => (
                      <span
                        key={term}
                        className="rounded px-1.5 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: 'var(--sw-primary-container)',
                          color: 'var(--sw-on-primary-container)',
                        }}
                      >
                        {term}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </section>

      {/* 手动新增长期记忆 */}
      <section
        className="sw-card space-y-3 p-4 text-xs"
        style={{ backgroundColor: 'var(--sw-surface)' }}
        data-testid="memory-manual-create"
      >
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          <BookmarkPlus className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
          手动录入长期记忆
        </div>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={newKind}
            onChange={(e) => setNewKind(e.target.value as 'fact' | 'summary')}
            className="sw-control px-2.5 py-2 text-xs outline-none"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <option value="fact">长期事实 (Fact)</option>
            <option value="summary">阶段摘要 (Summary)</option>
          </select>

          <select
            value={newOwner}
            onChange={(e) => setNewOwner(e.target.value)}
            className="sw-control px-2.5 py-2 text-xs outline-none"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <option value="public">公开记忆</option>
            {sessionCharacters.map((c) => (
              <option key={c.id} value={c.id}>
                仅 {c.name} 私有
              </option>
            ))}
          </select>
        </div>

        <textarea
          rows={3}
          value={newContent}
          onChange={(e) => setNewContent(e.target.value)}
          placeholder="记录关键约定、秘密线索或阶段性剧情概括…"
          className="sw-control w-full resize-none px-2.5 py-2 text-xs outline-none"
          style={{ backgroundColor: 'var(--sw-surface-high)' }}
          data-testid="memory-create-content"
        />

        <input
          value={newKeywords}
          onChange={(e) => setNewKeywords(e.target.value)}
          placeholder="关键词标签（逗号或空格分隔，提升召回权重）"
          className="sw-control w-full px-2.5 py-2 text-xs outline-none"
          style={{ backgroundColor: 'var(--sw-surface-high)' }}
          data-testid="memory-create-keywords"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-1.5">
            <span style={{ color: 'var(--sw-text-muted)' }}>重要度 {newImportance}</span>
            <input
              type="range"
              min={1}
              max={10}
              value={newImportance}
              onChange={(e) => setNewImportance(Number(e.target.value))}
              className="w-20"
            />
          </label>

          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={newPinned}
              onChange={(e) => setNewPinned(e.target.checked)}
            />
            <Pin className="h-3 w-3" />
            <span>钉住常驻前缀</span>
          </label>
        </div>

        <button
          type="button"
          onClick={() => void handleCreate()}
          disabled={!newContent.trim()}
          className="sw-control w-full py-2 font-medium disabled:opacity-50"
          style={{
            backgroundColor: 'var(--sw-primary)',
            color: 'var(--sw-on-primary)',
          }}
          data-testid="memory-create-submit"
        >
          写入记忆库
        </button>
      </section>
    </div>
  );
}
