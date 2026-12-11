import type { AbortSignalLike } from '../types/common.js';
import { buildProtocolRequest, parseNonStreamResponse, parseStreamPayload } from './protocols.js';
import type { ProviderRouter } from './router.js';
import { sanitizeText } from './sanitize.js';
import { parseNdjsonStream, parseSseStream } from './sse.js';
import type {
  DegradableParamGroup,
  HttpResponse,
  LlmHttpTransport,
  LlmRequest,
  LlmResult,
  LlmToolCall,
  LlmUsage,
  SecretResolver,
} from './types.js';
import { LlmAbortedError, LlmError, LlmHttpError, LlmStreamTruncatedError } from './types.js';

const DEGRADE_ORDER: readonly DegradableParamGroup[] = [
  'thinking',
  'response_format',
  'stream_options',
  'sampling_advanced',
  'tools',
];

export interface RetryPolicy {
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
}

export interface LlmGatewayOptions {
  readonly transport: LlmHttpTransport;
  readonly router: ProviderRouter;
  readonly resolveSecret: SecretResolver;
  readonly retry?: Partial<RetryPolicy>;
  readonly sleep?: (ms: number, signal?: AbortSignalLike) => Promise<void>;
  readonly random?: () => number;
  readonly now?: () => number;
}

interface GlobalTimers {
  readonly setTimeout: (cb: () => void, ms: number) => unknown;
  readonly clearTimeout: (id: unknown) => void;
}

function defaultAbortableSleep(ms: number, signal?: AbortSignalLike): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new LlmAbortedError());
  }
  if (ms <= 0) {
    return Promise.resolve();
  }
  const timers = globalThis as unknown as GlobalTimers;
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      timers.clearTimeout(timerId);
      reject(new LlmAbortedError());
    };
    const timerId = timers.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseRetryAfterMs(headers: Record<string, string>): number | undefined {
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() !== 'retry-after') continue;
    const secs = Number(val.trim());
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.round(secs * 1000);
    }
    const dateMs = Date.parse(val);
    if (Number.isFinite(dateMs)) {
      return Math.max(0, dateMs - Date.now());
    }
  }
  return undefined;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function isDegradableStatus(status: number): boolean {
  return status === 400 || status === 422;
}

function isAbortLikeError(err: unknown): boolean {
  if (err instanceof LlmAbortedError) return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

/**
 * 健壮 LLM 网关：
 * - complete() 与 stream() 统一路由、统一错误处理
 * - AbortSignal 强取消（请求前、退避期、流式迭代全阶段立即中断）
 * - 429/5xx 指数退避重试（尊重 Retry-After）
 * - 400/422 逐级剥离不支持参数自动降级
 * - 严格 SSE/NDJSON 终止信号校验，区分正常结束与中途断流
 * - 全链路 API Key 脱敏，绝不泄露密钥
 */
export class LlmGateway {
  private readonly transport: LlmHttpTransport;
  private readonly router: ProviderRouter;
  private readonly resolveSecret: SecretResolver;
  private readonly retry: RetryPolicy;
  private readonly sleep: (ms: number, signal?: AbortSignalLike) => Promise<void>;
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(options: LlmGatewayOptions) {
    this.transport = options.transport;
    this.router = options.router;
    this.resolveSecret = options.resolveSecret;
    this.retry = {
      maxRetries: options.retry?.maxRetries ?? 3,
      baseDelayMs: options.retry?.baseDelayMs ?? 600,
      maxDelayMs: options.retry?.maxDelayMs ?? 10_000,
    };
    this.sleep = options.sleep ?? defaultAbortableSleep;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? Date.now;
  }

  complete(request: LlmRequest): Promise<LlmResult> {
    return this.execute(request, false);
  }

  stream(request: LlmRequest): Promise<LlmResult> {
    return this.execute(request, true);
  }

  private async execute(request: LlmRequest, useStream: boolean): Promise<LlmResult> {
    const { signal } = request;
    if (signal?.aborted) {
      throw new LlmAbortedError();
    }

    const startedAt = this.now();
    const target = await this.router.resolve(request, this.resolveSecret);
    const knownSecrets = target.apiKey ? [target.apiKey] : [];

    const stripGroups = new Set<DegradableParamGroup>();
    const degradedParams: DegradableParamGroup[] = [];
    let retryCount = 0;
    let attempts = 0;

    while (true) {
      if (signal?.aborted) {
        throw new LlmAbortedError();
      }
      attempts += 1;

      const built = buildProtocolRequest({
        provider: target.provider,
        modelId: target.modelId,
        messages: request.messages,
        params: target.params,
        stream: useStream,
        responseFormat: request.responseFormat,
        tools: request.tools,
        toolChoice: request.toolChoice,
        apiKey: target.apiKey,
        stripGroups,
      });

      let emittedDelta = false;
      try {
        if (!useStream) {
          const resp = await this.transport.request({
            url: built.url,
            method: 'POST',
            headers: built.headers,
            body: built.body,
            signal,
          });
          await this.assertOkResponse(resp, knownSecrets);
          const rawText = await resp.text();
          const parsed = parseNonStreamResponse(target.provider.protocol, rawText);
          return {
            text: parsed.text,
            reasoning: parsed.reasoning,
            ...(parsed.toolCalls && parsed.toolCalls.length > 0
              ? { toolCalls: parsed.toolCalls }
              : {}),
            finishReason: parsed.finishReason,
            usage: {
              inputTokens: parsed.usage.inputTokens ?? 0,
              cachedTokens: parsed.usage.cachedTokens ?? 0,
              outputTokens: parsed.usage.outputTokens ?? 0,
            },
            latencyMs: Math.max(0, this.now() - startedAt),
            modelId: target.modelId,
            providerId: target.provider.id,
            degradedParams,
            attempts,
          };
        }

        const streamResp = await this.transport.stream({
          url: built.url,
          method: 'POST',
          headers: built.headers,
          body: built.body,
          signal,
        });
        await this.assertOkResponse(streamResp, knownSecrets);

        let fullText = '';
        let fullReasoning = '';
        let finishReason: string | null = null;
        let receivedTerminalSignal = false;
        const directToolCalls: LlmToolCall[] = [];
        const streamedToolCalls = new Map<
          number,
          { id: string; name: string; argumentsJson: string }
        >();
        const usage: { inputTokens: number; cachedTokens: number; outputTokens: number } = {
          inputTokens: 0,
          cachedTokens: 0,
          outputTokens: 0,
        };

        const applyPayload = (eventName: string, dataStr: string): void => {
          const parsed = parseStreamPayload(target.provider.protocol, eventName, dataStr);
          if (parsed.done) receivedTerminalSignal = true;
          if (parsed.finishReason) finishReason = parsed.finishReason;
          if (parsed.usage.inputTokens !== undefined) usage.inputTokens = parsed.usage.inputTokens;
          if (parsed.usage.cachedTokens !== undefined) {
            usage.cachedTokens = parsed.usage.cachedTokens;
          }
          if (parsed.usage.outputTokens !== undefined) {
            usage.outputTokens = parsed.usage.outputTokens;
          }
          if (parsed.toolCalls && parsed.toolCalls.length > 0) {
            directToolCalls.push(...parsed.toolCalls);
            emittedDelta = true;
          }
          if (parsed.toolCallDeltas && parsed.toolCallDeltas.length > 0) {
            for (const td of parsed.toolCallDeltas) {
              const slot = streamedToolCalls.get(td.index) ?? {
                id: '',
                name: '',
                argumentsJson: '',
              };
              if (td.id) slot.id = td.id;
              if (td.name) slot.name += td.name;
              if (td.argumentsDelta) slot.argumentsJson += td.argumentsDelta;
              streamedToolCalls.set(td.index, slot);
            }
            emittedDelta = true;
          }
          if (
            parsed.text ||
            parsed.reasoning ||
            (parsed.toolCallDeltas && parsed.toolCallDeltas.length > 0)
          ) {
            fullText += parsed.text;
            fullReasoning += parsed.reasoning;
            emittedDelta = true;
            request.onDelta?.({
              ...(parsed.text ? { text: parsed.text } : {}),
              ...(parsed.reasoning ? { reasoning: parsed.reasoning } : {}),
              ...(parsed.toolCallDeltas && parsed.toolCallDeltas.length > 0
                ? { toolCallDeltas: parsed.toolCallDeltas }
                : {}),
            });
          }
        };

        if (built.streamFormat === 'ndjson') {
          for await (const line of parseNdjsonStream(streamResp.body, signal)) {
            applyPayload('message', line);
          }
        } else {
          for await (const evt of parseSseStream(streamResp.body, signal)) {
            applyPayload(evt.event, evt.data);
          }
        }

        if (signal?.aborted) {
          throw new LlmAbortedError();
        }
        if (!receivedTerminalSignal) {
          throw new LlmStreamTruncatedError(fullText, fullReasoning);
        }

        const mergedToolCalls: LlmToolCall[] = [
          ...directToolCalls,
          ...[...streamedToolCalls.entries()]
            .sort((a, b) => a[0] - b[0])
            .filter(([, item]) => item.name.length > 0)
            .map(([idx, item]) => ({
              id: item.id || `stream_call_${idx}_${item.name}`,
              name: item.name,
              argumentsJson: item.argumentsJson || '{}',
            })),
        ];

        const finalUsage: LlmUsage = { ...usage };
        return {
          text: fullText,
          reasoning: fullReasoning,
          ...(mergedToolCalls.length > 0 ? { toolCalls: mergedToolCalls } : {}),
          finishReason,
          usage: finalUsage,
          latencyMs: Math.max(0, this.now() - startedAt),
          modelId: target.modelId,
          providerId: target.provider.id,
          degradedParams,
          attempts,
        };
      } catch (err) {
        if (signal?.aborted || isAbortLikeError(err)) {
          throw new LlmAbortedError();
        }

        // 400 / 422 逐级剥离不支持的可选参数并重试（仅在未发出流式增量前安全重试）
        if (err instanceof LlmHttpError && isDegradableStatus(err.status ?? 0) && !emittedDelta) {
          const nextGroup = DEGRADE_ORDER.find(
            (g) => built.includedGroups.has(g) && !stripGroups.has(g),
          );
          if (nextGroup) {
            stripGroups.add(nextGroup);
            degradedParams.push(nextGroup);
            continue;
          }
        }

        // 429 / 5xx / 网络抖动：指数退避重试（未发出流式增量前才重试，避免半截拼接重复文本）
        const retryable =
          !emittedDelta &&
          (err instanceof LlmHttpError
            ? err.retryable
            : !(err instanceof LlmError) || err.retryable);

        if (retryable && retryCount < this.retry.maxRetries) {
          const retryAfter = err instanceof LlmHttpError ? err.retryAfterMs : undefined;
          const expDelay = Math.min(
            this.retry.maxDelayMs,
            this.retry.baseDelayMs * 2 ** retryCount,
          );
          const jitter = Math.round(expDelay * 0.25 * this.random());
          const waitMs =
            retryAfter !== undefined
              ? Math.min(retryAfter, this.retry.maxDelayMs)
              : expDelay + jitter;
          retryCount += 1;
          await this.sleep(waitMs, signal);
          continue;
        }

        throw this.sanitizeError(err, knownSecrets);
      }
    }
  }

  private async assertOkResponse(
    resp: HttpResponse,
    knownSecrets: readonly string[],
  ): Promise<void> {
    if (resp.status >= 200 && resp.status < 300) return;
    let rawBody = '';
    try {
      rawBody = await resp.text();
    } catch {
      rawBody = '';
    }
    const safeBody = sanitizeText(rawBody, knownSecrets).slice(0, 1000);
    const retryAfterMs = parseRetryAfterMs(resp.headers);
    throw new LlmHttpError(
      resp.status,
      `LLM 请求失败 (HTTP ${resp.status})${safeBody ? `: ${safeBody}` : ''}`,
      {
        responseBody: safeBody,
        retryable: isRetryableStatus(resp.status),
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      },
    );
  }

  private sanitizeError(err: unknown, knownSecrets: readonly string[]): LlmError {
    if (err instanceof LlmError) {
      const cleanMsg = sanitizeText(err.message, knownSecrets);
      if (cleanMsg === err.message) return err;
      return new LlmError(err.code, cleanMsg, {
        ...(err.status !== undefined ? { status: err.status } : {}),
        retryable: err.retryable,
      });
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    return new LlmError('NETWORK_ERROR', sanitizeText(rawMsg, knownSecrets), {
      retryable: true,
    });
  }
}
