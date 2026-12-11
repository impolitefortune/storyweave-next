import type { TurnTraceMemoryHit } from '@storyweave/core';
import { Brain, Lock } from 'lucide-react';

interface MemoryHitsCardProps {
  readonly hits: readonly TurnTraceMemoryHit[];
  readonly droppedOldMessageCount?: number;
}

/** 调试器 Prompt 标签页中的分层记忆召回溯源卡片 */
export function MemoryHitsCard({ hits, droppedOldMessageCount }: MemoryHitsCardProps) {
  if (hits.length === 0 && !droppedOldMessageCount) return null;

  return (
    <div
      className="sw-control space-y-1.5 p-3"
      style={{ backgroundColor: 'var(--sw-surface-low)' }}
      data-testid="inspector-memory-hits"
    >
      <div className="flex flex-wrap items-center justify-between gap-1 font-semibold">
        <span className="flex items-center gap-1.5">
          <Brain className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
          分层记忆相关性召回（{hits.length} 条）
        </span>
        {droppedOldMessageCount !== undefined && droppedOldMessageCount > 0 && (
          <span className="font-mono text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
            滑动窗口已折起 {droppedOldMessageCount} 条早期原文
          </span>
        )}
      </div>

      {hits.length === 0 ? (
        <div className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
          本轮相关性检索零命中（严格不凑数，避免无关记忆污染上下文）。
        </div>
      ) : (
        <div className="space-y-1.5">
          {hits.map((hit) => (
            <div
              key={hit.memoryId}
              className="rounded px-2 py-1.5"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                <span className="inline-flex items-center gap-1 font-medium">
                  {hit.ownerCharacterId && <Lock className="h-3 w-3 text-amber-500" />}
                  {hit.kind === 'summary' ? '阶段摘要' : '长期事实'}
                </span>
                <span className="font-mono" style={{ color: 'var(--sw-primary)' }}>
                  score {hit.score.toFixed(2)} · 命中: {hit.matchedTerms.slice(0, 5).join(', ')}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] leading-relaxed">{hit.excerpt}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
