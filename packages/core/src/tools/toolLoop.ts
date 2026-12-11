import type { LlmGateway } from '../llm/gateway.js';
import {
  LlmAbortedError,
  type LlmHttpTransport,
  type LlmMessage,
  type LlmResult,
  type LlmStreamDelta,
  type LlmToolCall,
  type SecretResolver,
} from '../llm/types.js';
import type {
  AbortSignalLike,
  Character,
  Message,
  ModelRouteSlot,
  Provider,
  SessionToolConfig,
  TurnTraceToolCall,
} from '../types/index.js';
import { DEFAULT_SESSION_TOOL_CONFIG } from '../types/session.js';
import { createDiceToolHandler } from './diceTool.js';
import { createHistorySearchToolHandler } from './historySearchTool.js';
import {
  createLinkedToolAbortControl,
  type RpToolHandler,
  type WebSearchAdapterConfig,
} from './toolTypes.js';
import { createWebSearchToolHandler } from './webSearchTool.js';

export function resolveToolConfig(config?: Partial<SessionToolConfig>): SessionToolConfig {
  return {
    enabled: config?.enabled ?? DEFAULT_SESSION_TOOL_CONFIG.enabled,
    enableHistorySearch:
      config?.enableHistorySearch ?? DEFAULT_SESSION_TOOL_CONFIG.enableHistorySearch,
    enableDiceRoll: config?.enableDiceRoll ?? DEFAULT_SESSION_TOOL_CONFIG.enableDiceRoll,
    enableWebSearch: config?.enableWebSearch ?? DEFAULT_SESSION_TOOL_CONFIG.enableWebSearch,
    maxRounds: config?.maxRounds ?? DEFAULT_SESSION_TOOL_CONFIG.maxRounds,
    toolTimeoutMs: config?.toolTimeoutMs ?? DEFAULT_SESSION_TOOL_CONFIG.toolTimeoutMs,
  };
}

export interface BuildRpToolRegistryInput {
  readonly config?: Partial<SessionToolConfig>;
  readonly historyMessages: readonly Message[];
  readonly characters: readonly Character[];
  readonly userName?: string;
  readonly viewerCharacterId?: string | null;
  readonly enablePrivateMemory: boolean;
  readonly webSearchConfig?: WebSearchAdapterConfig;
  readonly httpTransport?: LlmHttpTransport;
  readonly resolveSecret?: SecretResolver;
  readonly defaultDiceSeed?: string | number;
  readonly fallbackRng?: () => number;
}

/** 按会话工具开关与当前角色物理可见域组装专属 Function Calling 工具清单 */
export function buildRpToolRegistry(input: BuildRpToolRegistryInput): RpToolHandler[] {
  const cfg = resolveToolConfig(input.config);
  if (!cfg.enabled) return [];

  const handlers: RpToolHandler[] = [];

  if (cfg.enableHistorySearch) {
    handlers.push(
      createHistorySearchToolHandler({
        historyMessages: input.historyMessages,
        characters: input.characters,
        ...(input.userName ? { userName: input.userName } : {}),
        viewerCharacterId: input.viewerCharacterId,
        enablePrivateMemory: input.enablePrivateMemory,
      }),
    );
  }

  if (cfg.enableDiceRoll) {
    handlers.push(
      createDiceToolHandler({
        ...(input.defaultDiceSeed !== undefined ? { defaultSeed: input.defaultDiceSeed } : {}),
        ...(input.fallbackRng ? { fallbackRng: input.fallbackRng } : {}),
      }),
    );
  }

  if (
    cfg.enableWebSearch &&
    input.webSearchConfig &&
    input.webSearchConfig.provider !== 'none' &&
    input.httpTransport &&
    input.resolveSecret
  ) {
    handlers.push(
      createWebSearchToolHandler({
        config: input.webSearchConfig,
        transport: input.httpTransport,
        resolveSecret: input.resolveSecret,
      }),
    );
  }

  return handlers;
}

export interface RunLlmToolLoopInput {
  readonly gateway: LlmGateway;
  readonly target:
    | { readonly kind: 'slot'; readonly slot: ModelRouteSlot; readonly stream: boolean }
    | {
        readonly kind: 'provider';
        readonly provider: Provider;
        readonly modelId: string;
        readonly stream: boolean;
      };
  readonly messages: readonly LlmMessage[];
  readonly tools: readonly RpToolHandler[];
  readonly signal: AbortSignalLike;
  readonly maxRounds?: number;
  readonly toolTimeoutMs?: number;
  readonly onDelta?: (delta: LlmStreamDelta) => void;
  readonly onToolExecuting?: (toolName: string, callId: string) => void;
  readonly now?: () => number;
}

export interface RunLlmToolLoopResult {
  readonly finalResult: LlmResult;
  readonly allResults: LlmResult[];
  readonly toolTraces: TurnTraceToolCall[];
}

function parseArgsSafe(argumentsJson: string): {
  readonly ok: boolean;
  readonly args: Record<string, unknown>;
  readonly error?: string;
} {
  const trimmed = argumentsJson.trim();
  if (!trimmed) return { ok: true, args: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, args: parsed as Record<string, unknown> };
    }
    return { ok: false, args: {}, error: '工具参数必须是 JSON 对象' };
  } catch (err) {
    return {
      ok: false,
      args: {},
      error: `工具参数不是合法 JSON：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function executeSingleToolCall(
  call: LlmToolCall,
  handlerMap: ReadonlyMap<string, RpToolHandler>,
  parentSignal: AbortSignalLike,
  timeoutMs: number,
  now: () => number,
): Promise<{ readonly toolMessage: LlmMessage; readonly trace: TurnTraceToolCall }> {
  const startedAt = now();
  const argsSummary = call.argumentsJson.slice(0, 160);
  const handler = handlerMap.get(call.name);
  if (!handler) {
    const payload = JSON.stringify({ ok: false, error: `未知工具：${call.name}` });
    return {
      toolMessage: { role: 'tool', name: call.name, toolCallId: call.id, content: payload },
      trace: {
        callId: call.id,
        toolName: call.name,
        argsSummary,
        resultSummary: `未知工具：${call.name}`,
        status: 'error',
        latencyMs: Math.max(0, now() - startedAt),
      },
    };
  }

  const parsedArgs = parseArgsSafe(call.argumentsJson);
  if (!parsedArgs.ok) {
    const payload = JSON.stringify({ ok: false, error: parsedArgs.error });
    return {
      toolMessage: { role: 'tool', name: call.name, toolCallId: call.id, content: payload },
      trace: {
        callId: call.id,
        toolName: call.name,
        argsSummary,
        resultSummary: parsedArgs.error ?? '参数解析失败',
        status: 'error',
        latencyMs: Math.max(0, now() - startedAt),
      },
    };
  }

  const linked = createLinkedToolAbortControl(parentSignal, timeoutMs);
  try {
    let abortRejector: ((err: Error) => void) | null = null;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      abortRejector = reject;
      if (linked.signal.aborted) {
        reject(new Error('TOOL_ABORTED'));
      } else {
        linked.signal.addEventListener('abort', () => reject(new Error('TOOL_ABORTED')), {
          once: true,
        });
      }
    });
    // 防止未消费 rejection
    void abortPromise.catch(() => {});

    const execPromise = handler.execute(parsedArgs.args, {
      signal: linked.signal,
      timeoutMs,
      now,
    });

    const outcome = await Promise.race([execPromise, abortPromise]);
    void abortRejector;
    const latencyMs = Math.max(0, now() - startedAt);
    const content = JSON.stringify(
      outcome.ok
        ? { ok: true, ...(outcome.data ?? {}) }
        : { ok: false, error: outcome.error ?? '工具执行失败' },
    );

    return {
      toolMessage: { role: 'tool', name: call.name, toolCallId: call.id, content },
      trace: {
        callId: call.id,
        toolName: call.name,
        argsSummary,
        resultSummary: outcome.summary.slice(0, 200),
        status: outcome.ok ? 'ok' : 'error',
        latencyMs,
      },
    };
  } catch (err) {
    const latencyMs = Math.max(0, now() - startedAt);
    if (parentSignal.aborted) {
      throw new LlmAbortedError();
    }
    if (linked.isTimedOut()) {
      const msg = `工具 ${call.name} 执行超时（>${timeoutMs}ms）`;
      return {
        toolMessage: {
          role: 'tool',
          name: call.name,
          toolCallId: call.id,
          content: JSON.stringify({ ok: false, timedOut: true, error: msg }),
        },
        trace: {
          callId: call.id,
          toolName: call.name,
          argsSummary,
          resultSummary: msg,
          status: 'timeout',
          latencyMs,
        },
      };
    }
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      toolMessage: {
        role: 'tool',
        name: call.name,
        toolCallId: call.id,
        content: JSON.stringify({ ok: false, error: errMsg }),
      },
      trace: {
        callId: call.id,
        toolName: call.name,
        argsSummary,
        resultSummary: `执行异常：${errMsg}`.slice(0, 200),
        status: 'error',
        latencyMs,
      },
    };
  } finally {
    linked.cleanup();
  }
}

/**
 * Function Calling 全链路调度循环（带最大轮次上限、单工具超时保护、强取消隔离与全轮 Usage 汇总）。
 */
export async function runLlmWithToolLoop(
  input: RunLlmToolLoopInput,
): Promise<RunLlmToolLoopResult> {
  if (input.signal.aborted) throw new LlmAbortedError();

  const now = input.now ?? Date.now;
  const maxRounds = Math.max(1, Math.min(8, Math.floor(input.maxRounds ?? 4)));
  const toolTimeoutMs = Math.max(50, Math.floor(input.toolTimeoutMs ?? 12_000));
  const handlerMap = new Map(input.tools.map((t) => [t.name, t]));
  const definitions = input.tools.map((t) => t.definition);

  const conversation: LlmMessage[] = [...input.messages];
  const allResults: LlmResult[] = [];
  const toolTraces: TurnTraceToolCall[] = [];

  const invokeLlm = async (allowTools: boolean): Promise<LlmResult> => {
    const req = {
      ...(input.target.kind === 'slot'
        ? { slot: input.target.slot }
        : { provider: input.target.provider, modelId: input.target.modelId }),
      messages: conversation,
      ...(allowTools && definitions.length > 0
        ? { tools: definitions, toolChoice: 'auto' as const }
        : {}),
      signal: input.signal,
      ...(input.onDelta ? { onDelta: input.onDelta } : {}),
    };
    const res = input.target.stream
      ? await input.gateway.stream(req)
      : await input.gateway.complete(req);
    if (input.signal.aborted) throw new LlmAbortedError();
    allResults.push(res);
    return res;
  };

  if (definitions.length === 0) {
    const single = await invokeLlm(false);
    return { finalResult: single, allResults, toolTraces };
  }

  for (let round = 0; round < maxRounds; round += 1) {
    const res = await invokeLlm(true);
    const calls = res.toolCalls;
    if (!calls || calls.length === 0) {
      return { finalResult: res, allResults, toolTraces };
    }

    conversation.push({
      role: 'assistant',
      content: res.text,
      toolCalls: calls,
    });

    for (const call of calls) {
      if (input.signal.aborted) throw new LlmAbortedError();
      input.onToolExecuting?.(call.name, call.id);
      const { toolMessage, trace } = await executeSingleToolCall(
        call,
        handlerMap,
        input.signal,
        toolTimeoutMs,
        now,
      );
      toolTraces.push(trace);
      conversation.push(toolMessage);
    }
  }

  // 达到 maxRounds 上限后，关闭 tools 做最后一次文本收束，确保始终输出自然叙事回复
  const finalResult = await invokeLlm(false);
  return { finalResult, allResults, toolTraces };
}
