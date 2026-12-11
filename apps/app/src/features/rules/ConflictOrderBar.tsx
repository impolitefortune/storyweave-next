import type { ConflictSource } from '@storyweave/core';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { CONFLICT_SOURCE_LABELS, moveConflictSource } from './rulesHelpers';

interface ConflictOrderBarProps {
  readonly conflictOrder: readonly ConflictSource[];
  readonly onChange: (next: ConflictSource[]) => void;
}

/** 冲突裁决优先级顺序条（左高右低） */
export function ConflictOrderBar({ conflictOrder, onChange }: ConflictOrderBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span style={{ color: 'var(--sw-text-muted)' }}>冲突裁决优先级（左高右低）：</span>
      {conflictOrder.map((src, idx) => (
        <div
          key={src}
          className="sw-control flex items-center gap-1 px-2 py-1"
          style={{
            backgroundColor: 'var(--sw-surface-low)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        >
          <span className="font-mono text-[11px]" style={{ color: 'var(--sw-primary)' }}>
            #{idx + 1}
          </span>
          <span className="font-medium">{CONFLICT_SOURCE_LABELS[src]}</span>
          <button
            type="button"
            aria-label={`前移 ${CONFLICT_SOURCE_LABELS[src]}`}
            disabled={idx === 0}
            onClick={() => onChange(moveConflictSource(conflictOrder, idx, -1))}
            className="p-0.5 disabled:opacity-30"
          >
            <ArrowLeft className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label={`后移 ${CONFLICT_SOURCE_LABELS[src]}`}
            disabled={idx === conflictOrder.length - 1}
            onClick={() => onChange(moveConflictSource(conflictOrder, idx, 1))}
            className="p-0.5 disabled:opacity-30"
          >
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      ))}
    </div>
  );
}
