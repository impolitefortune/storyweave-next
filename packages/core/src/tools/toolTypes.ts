import { createAbortController } from '../llm/sessionLock.js';
import type { LlmToolDefinition } from '../llm/types.js';
import type { AbortSignalLike } from '../types/common.js';
import type { TurnTraceToolCall } from '../types/session.js';

export type RpToolName = 'search_story_history' | 'roll_dice_or_draw' | 'web_search';

export interface RpToolExecutionContext {
  readonly signal: AbortSignalLike;
  readonly timeoutMs: number;
  readonly now: () => number;
}

export interface RpToolExecutionOutput {
  readonly ok: boolean;
  /** 传给模型阅读的结构化结果对象（会被序列化为 JSON 字符串） */
  readonly data?: Record<string, unknown>;
  /** 出错时的可读错误说明 */
  readonly error?: string;
  /** 用于调试器的一行中文摘要 */
  readonly summary: string;
}

export interface RpToolHandler {
  readonly name: string;
  readonly definition: LlmToolDefinition;
  execute(
    args: Record<string, unknown>,
    ctx: RpToolExecutionContext,
  ): Promise<RpToolExecutionOutput>;
}

export type WebSearchProviderKind = 'none' | 'tavily' | 'custom';

/** 用户自配联网检索适配器配置（绝不硬编码第三方密钥或私有代理） */
export interface WebSearchAdapterConfig {
  readonly provider: WebSearchProviderKind;
  /** 可选自定义端点；tavily 默认走官方 https://api.tavily.com/search */
  readonly endpoint: string;
  /** 指向 ISecretStore 的密钥引用 ID（绝不直接存明文 API Key） */
  readonly secretRefId: string | null;
  /** custom 模式下的鉴权请求头名（默认 Authorization） */
  readonly customHeaderName: string;
  /** custom 模式下是否自动在密钥前加 Bearer 前缀 */
  readonly customHeaderBearer: boolean;
  readonly maxResults: number;
  readonly timeoutMs: number;
}

export const DEFAULT_WEB_SEARCH_ADAPTER_CONFIG: WebSearchAdapterConfig = {
  provider: 'none',
  endpoint: '',
  secretRefId: 'tool:web_search:api_key',
  customHeaderName: 'Authorization',
  customHeaderBearer: true,
  maxResults: 5,
  timeoutMs: 10_000,
};

export interface LinkedToolAbortControl {
  readonly signal: AbortSignalLike;
  readonly isTimedOut: () => boolean;
  readonly cleanup: () => void;
}

interface GlobalTimers {
  readonly setTimeout: (cb: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

/**
 * 为单次工具执行构造联合中止信号：
 * - 外层回合 AbortSignal 中止时立即传递中止；
 * - 超过 timeoutMs 时触发超时中止，区分「用户取消」与「单工具超时」。
 */
export function createLinkedToolAbortControl(
  parentSignal: AbortSignalLike,
  timeoutMs: number,
): LinkedToolAbortControl {
  const controller = createAbortController();
  let timedOut = false;

  const onParentAbort = (): void => {
    controller.abort();
  };

  if (parentSignal.aborted) {
    controller.abort();
  } else {
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  const timers = globalThis as unknown as GlobalTimers;
  const clampedTimeout = Math.max(50, Math.floor(timeoutMs));
  const timerId =
    !parentSignal.aborted && Number.isFinite(clampedTimeout)
      ? timers.setTimeout(() => {
          if (!parentSignal.aborted) {
            timedOut = true;
            controller.abort();
          }
        }, clampedTimeout)
      : null;

  const cleanup = (): void => {
    if (timerId !== null) {
      timers.clearTimeout(timerId);
    }
    parentSignal.removeEventListener('abort', onParentAbort);
  };

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    cleanup,
  };
}

export type ToolCallTraceEntry = TurnTraceToolCall;
