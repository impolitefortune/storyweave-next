import type { AbortSignalLike } from '../types/common.js';
import { LlmError } from './types.js';

/** 创建独立的无 DOM 依赖 AbortController，与浏览器/Node AbortSignal 结构兼容 */
export function createAbortController(): {
  readonly signal: AbortSignalLike;
  abort(reason?: unknown): void;
} {
  let aborted = false;
  let reason: unknown = undefined;
  const listeners = new Set<() => void>();
  const onceMap = new Map<() => void, () => void>();

  const signal: AbortSignalLike = {
    get aborted(): boolean {
      return aborted;
    },
    get reason(): unknown {
      return reason;
    },
    addEventListener(_type, listener, options) {
      if (aborted) {
        listener();
        return;
      }
      if (options?.once) {
        const wrapped = (): void => {
          listeners.delete(wrapped);
          onceMap.delete(listener);
          listener();
        };
        onceMap.set(listener, wrapped);
        listeners.add(wrapped);
      } else {
        listeners.add(listener);
      }
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
      const wrapped = onceMap.get(listener);
      if (wrapped) {
        listeners.delete(wrapped);
        onceMap.delete(listener);
      }
    },
  };

  return {
    signal,
    abort(abortReason?: unknown) {
      if (aborted) return;
      aborted = true;
      reason = abortReason ?? new Error('Aborted');
      for (const fn of [...listeners]) {
        fn();
      }
      listeners.clear();
      onceMap.clear();
    },
  };
}

export interface SessionTurnLease {
  readonly sessionId: string;
  readonly signal: AbortSignalLike;
  abort(reason?: unknown): void;
  release(): void;
}

interface ActiveTurnEntry {
  readonly abort: (reason?: unknown) => void;
  readonly done: Promise<void>;
}

/**
 * 会话级单回合互斥锁与取消控制器：
 * 保证同一会话同一时刻只有一个生成回合可落库，点击停止后立即中止底层流并等待旧回合回收。
 */
export class SessionTurnLock {
  private readonly active = new Map<string, ActiveTurnEntry>();

  isRunning(sessionId: string): boolean {
    return this.active.has(sessionId);
  }

  acquire(sessionId: string): SessionTurnLease {
    if (this.active.has(sessionId)) {
      throw new LlmError('ABORTED', `会话 ${sessionId} 存在未结束的生成回合，禁止并发落库`, {
        retryable: false,
      });
    }

    const ctrl = createAbortController();
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    let released = false;

    this.active.set(sessionId, { abort: ctrl.abort, done });

    return {
      sessionId,
      signal: ctrl.signal,
      abort: (reason?: unknown) => ctrl.abort(reason),
      release: () => {
        if (released) return;
        released = true;
        this.active.delete(sessionId);
        resolveDone();
      },
    };
  }

  /** 立即中止当前会话回合，并等待旧回合彻底释放清理完毕 */
  async abortAndWait(sessionId: string, reason?: unknown): Promise<void> {
    const entry = this.active.get(sessionId);
    if (!entry) return;
    entry.abort(reason);
    await entry.done;
  }
}
