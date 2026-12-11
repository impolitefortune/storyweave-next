import type { Character, Memory } from '@storyweave/core';
import { Check, Edit3, Lock, Pin, Trash2, X } from 'lucide-react';
import { useState } from 'react';

interface MemoryListCardProps {
  readonly memory: Memory;
  readonly characters: readonly Character[];
  readonly onSave: (next: Memory) => Promise<void>;
  readonly onDelete: (id: string) => Promise<void>;
}

export function MemoryListCard({ memory, characters, onSave, onDelete }: MemoryListCardProps) {
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(memory.content);
  const [keywordsText, setKeywordsText] = useState(memory.keywords.join(', '));

  const ownerName = memory.ownerCharacterId
    ? (characters.find((c) => c.id === memory.ownerCharacterId)?.name ?? '角色私有')
    : '公开';

  const handleTogglePin = async () => {
    await onSave({ ...memory, pinned: !memory.pinned, updatedAt: Date.now() });
  };

  const handleSave = async () => {
    const trimmed = content.trim();
    if (!trimmed) return;
    const keywords = keywordsText
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    await onSave({ ...memory, content: trimmed, keywords, updatedAt: Date.now() });
    setEditing(false);
  };

  return (
    <article
      className="sw-control space-y-2 p-3 text-xs"
      style={{
        backgroundColor: 'var(--sw-surface-high)',
        border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
      }}
      data-testid={`memory-card-${memory.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span
            className="rounded px-1.5 py-0.5 font-medium"
            style={{
              backgroundColor: 'var(--sw-primary-container)',
              color: 'var(--sw-on-primary-container)',
            }}
          >
            {memory.kind === 'summary' ? '阶段摘要' : '长期事实'}
          </span>
          <span
            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5"
            style={{
              backgroundColor: memory.ownerCharacterId
                ? 'rgba(217, 119, 6, 0.2)'
                : 'var(--sw-surface)',
            }}
          >
            {memory.ownerCharacterId && <Lock className="h-2.5 w-2.5" />}
            {ownerName}
          </span>
          {memory.turnRange && (
            <span className="font-mono" style={{ color: 'var(--sw-text-muted)' }}>
              第 {memory.turnRange.startFloor}-{memory.turnRange.endFloor} 楼
            </span>
          )}
          <span style={{ color: 'var(--sw-text-muted)' }}>重要度 {memory.importance}</span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleTogglePin()}
            title={memory.pinned ? '取消钉住' : '钉住到静态前缀区'}
            className="sw-control p-1"
            style={{
              backgroundColor: memory.pinned ? 'var(--sw-primary-container)' : 'var(--sw-surface)',
              color: memory.pinned ? 'var(--sw-primary)' : 'var(--sw-text-muted)',
            }}
          >
            <Pin className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setContent(memory.content);
              setKeywordsText(memory.keywords.join(', '));
              setEditing(true);
            }}
            title="编辑记忆"
            className="sw-control p-1"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void onDelete(memory.id)}
            title="删除记忆"
            className="sw-control p-1"
            style={{ backgroundColor: 'var(--sw-surface)', color: 'var(--sw-error)' }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {editing ? (
        <div className="space-y-2">
          <textarea
            rows={3}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="sw-control w-full resize-none px-2 py-1.5 text-xs outline-none"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          />
          <input
            value={keywordsText}
            onChange={(e) => setKeywordsText(e.target.value)}
            placeholder="关键词（逗号分隔）"
            className="sw-control w-full px-2 py-1.5 text-xs outline-none"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="sw-control flex items-center gap-1 px-2.5 py-1"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            >
              <X className="h-3 w-3" />
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              className="sw-control flex items-center gap-1 px-2.5 py-1 font-medium"
              style={{
                backgroundColor: 'var(--sw-primary)',
                color: 'var(--sw-on-primary)',
              }}
            >
              <Check className="h-3 w-3" />
              保存
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="whitespace-pre-wrap leading-relaxed">{memory.content}</p>
          {memory.keywords.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {memory.keywords.map((kw) => (
                <span
                  key={kw}
                  className="rounded px-1.5 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: 'var(--sw-surface)',
                    color: 'var(--sw-text-muted)',
                  }}
                >
                  #{kw}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </article>
  );
}
