import type {
  AbortSignalLike,
  HttpRequest,
  HttpResponse,
  HttpStreamResponse,
} from '@storyweave/core';
import type { IHttpClient } from '../contracts.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface FetchHttpClientOptions {
  readonly fetchImpl?: FetchLike;
}

function normalizeHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function createAbortError(): Error {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

function createBridgedController(
  externalSignal?: AbortSignalLike,
  timeoutMs?: number,
): { controller: AbortController; cleanup: () => void } {
  const controller = new AbortController();
  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason ?? createAbortError());
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs !== undefined && timeoutMs > 0 && !controller.signal.aborted) {
    timer = setTimeout(() => {
      controller.abort(new Error(`请求超时 (${timeoutMs}ms)`));
    }, timeoutMs);
  }

  return {
    controller,
    cleanup: () => {
      if (timer !== undefined) clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

/**
 * Web 端标准 Fetch 客户端：
 * 支持流式字节读取，并在 AbortSignal 触发时立即 cancel 底层 ReadableStreamReader，避免幽灵连接滞留。
 */
export class FetchHttpClient implements IHttpClient {
  private readonly fetchImpl: FetchLike;

  constructor(options: FetchHttpClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    const { controller, cleanup } = createBridgedController(req.signal, req.timeoutMs);
    try {
      const response = await this.fetchImpl(req.url, {
        method: req.method,
        ...(req.headers ? { headers: req.headers } : {}),
        ...(req.body !== undefined ? { body: req.body } : {}),
        signal: controller.signal,
      });
      const headers = normalizeHeaders(response.headers);
      return {
        status: response.status,
        headers,
        text: () => response.text(),
      };
    } finally {
      cleanup();
    }
  }

  async stream(req: HttpRequest): Promise<HttpStreamResponse> {
    const { controller, cleanup } = createBridgedController(req.signal, req.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(req.url, {
        method: req.method,
        ...(req.headers ? { headers: req.headers } : {}),
        ...(req.body !== undefined ? { body: req.body } : {}),
        signal: controller.signal,
      });
    } catch (err) {
      cleanup();
      throw err;
    }

    const headers = normalizeHeaders(response.headers);
    let consumed = false;

    const bodyIterable: AsyncIterable<Uint8Array> = {
      async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
        consumed = true;
        if (!response.body) {
          cleanup();
          return;
        }
        const reader = response.body.getReader();
        const onAbort = (): void => {
          void reader.cancel(controller.signal.reason).catch(() => undefined);
        };
        if (controller.signal.aborted) {
          onAbort();
          cleanup();
          reader.releaseLock();
          throw createAbortError();
        }
        controller.signal.addEventListener('abort', onAbort, { once: true });
        try {
          while (true) {
            if (controller.signal.aborted) {
              throw createAbortError();
            }
            const { done, value } = await reader.read();
            if (controller.signal.aborted) {
              throw createAbortError();
            }
            if (done) break;
            if (value) yield value;
          }
        } finally {
          controller.signal.removeEventListener('abort', onAbort);
          cleanup();
          try {
            reader.releaseLock();
          } catch {
            // reader 可能已随 cancel 释放
          }
        }
      },
    };

    return {
      status: response.status,
      headers,
      body: bodyIterable,
      text: async () => {
        try {
          if (consumed) return '';
          consumed = true;
          return await response.text();
        } finally {
          cleanup();
        }
      },
    };
  }
}
