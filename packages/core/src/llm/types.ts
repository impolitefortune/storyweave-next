import type { AbortSignalLike } from '../types/common.js';
import type { GenerationParams, ModelRouteSlot, Provider } from '../types/provider.js';

export type LlmMessageRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LlmMessage {
  readonly role: LlmMessageRole;
  readonly content: string;
  readonly name?: string;
}

export interface HttpRequest {
  readonly url: string;
  readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  readonly headers?: Record<string, string>;
  readonly body?: string;
  readonly signal?: AbortSignalLike;
  readonly timeoutMs?: number;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  text(): Promise<string>;
}

export interface HttpStreamResponse extends HttpResponse {
  readonly body: AsyncIterable<Uint8Array>;
}

/** 平台无关的底层 HTTP 传输契约（由 @storyweave/platform 的 Web / Capacitor / Tauri 实现） */
export interface LlmHttpTransport {
  request(req: HttpRequest): Promise<HttpResponse>;
  stream(req: HttpRequest): Promise<HttpStreamResponse>;
}

/** 密钥解析回调，仅在发包前按需读取，绝不缓存在业务实体内 */
export type SecretResolver = (secretRefId: string) => Promise<string | undefined>;

export type LlmResponseFormat =
  | { readonly type: 'text' }
  | { readonly type: 'json_object' }
  | {
      readonly type: 'json_schema';
      readonly name: string;
      readonly schema: Record<string, unknown>;
    };

export interface LlmStreamDelta {
  readonly text?: string;
  readonly reasoning?: string;
}

export interface LlmUsage {
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
}

export interface LlmRequest {
  /** 通过任务槽位路由（与 provider+modelId 二选一） */
  readonly slot?: ModelRouteSlot;
  /** 直接指定服务商（用于连通性测试或覆盖路由） */
  readonly provider?: Provider;
  readonly modelId?: string;
  readonly messages: readonly LlmMessage[];
  readonly params?: Partial<GenerationParams>;
  readonly responseFormat?: LlmResponseFormat;
  readonly signal?: AbortSignalLike;
  readonly onDelta?: (delta: LlmStreamDelta) => void;
}

export type DegradableParamGroup =
  'thinking' | 'response_format' | 'stream_options' | 'sampling_advanced';

export interface LlmResult {
  readonly text: string;
  readonly reasoning: string;
  readonly finishReason: string | null;
  readonly usage: LlmUsage;
  readonly latencyMs: number;
  readonly modelId: string;
  readonly providerId: string;
  /** 本次调用为兼容目标节点而自动剥离的参数组列表 */
  readonly degradedParams: readonly DegradableParamGroup[];
  readonly attempts: number;
}

export type LlmErrorCode =
  | 'ABORTED'
  | 'HTTP_ERROR'
  | 'NETWORK_ERROR'
  | 'STREAM_TRUNCATED'
  | 'ROUTE_NOT_FOUND'
  | 'SECRET_MISSING'
  | 'INVALID_RESPONSE';

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(
    code: LlmErrorCode,
    message: string,
    options?: { status?: number; retryable?: boolean; cause?: unknown },
  ) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
    this.status = options?.status;
    this.retryable = options?.retryable ?? false;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export class LlmAbortedError extends LlmError {
  constructor(message = '请求已被用户取消') {
    super('ABORTED', message, { retryable: false });
    this.name = 'LlmAbortedError';
  }
}

export class LlmHttpError extends LlmError {
  readonly responseBody: string;
  readonly retryAfterMs?: number;

  constructor(
    status: number,
    message: string,
    options: { responseBody: string; retryable: boolean; retryAfterMs?: number },
  ) {
    super('HTTP_ERROR', message, { status, retryable: options.retryable });
    this.name = 'LlmHttpError';
    this.responseBody = options.responseBody;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export class LlmStreamTruncatedError extends LlmError {
  readonly partialText: string;
  readonly partialReasoning: string;

  constructor(
    partialText: string,
    partialReasoning: string,
    message = '流式响应在未收到结束信号前意外中断',
  ) {
    super('STREAM_TRUNCATED', message, { retryable: false });
    this.name = 'LlmStreamTruncatedError';
    this.partialText = partialText;
    this.partialReasoning = partialReasoning;
  }
}

export class LlmRouteNotFoundError extends LlmError {
  constructor(message: string) {
    super('ROUTE_NOT_FOUND', message, { retryable: false });
    this.name = 'LlmRouteNotFoundError';
  }
}
