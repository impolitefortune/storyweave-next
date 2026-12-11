import { describe, expect, it } from 'vitest';
import type {
  HttpRequest,
  HttpResponse,
  HttpStreamResponse,
  LlmHttpTransport,
  ModelRoute,
  Provider,
} from '@storyweave/core';
import {
  assembleMessages,
  createAbortController,
  LlmAbortedError,
  LlmGateway,
  LlmHttpError,
  LlmStreamTruncatedError,
  parseSseStream,
  ProviderRouter,
  REDACTED_VALUE,
  sanitizeText,
  sanitizeValue,
  SessionTurnLock,
} from '@storyweave/core';

const NOW = 1_730_000_000_000;

function makeProvider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: 'prov-openai',
    name: 'Test OpenAI Compatible',
    protocol: 'openai_compatible',
    baseUrl: 'https://example.invalid/v1',
    secretRefId: 'sec-openai',
    defaultModel: 'test-model',
    extraHeaders: {},
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeRoute(overrides: Partial<ModelRoute> = {}): ModelRoute {
  return {
    id: 'route-1',
    slot: 'chat_slot_1',
    providerId: 'prov-openai',
    modelId: 'test-model',
    params: { stream: true, temperature: 0.7 },
    updatedAt: NOW,
    ...overrides,
  };
}

function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

async function* chunksOf(parts: readonly Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) {
    yield part;
  }
}

describe('标准多轮 messages[] 组装器与 Prompt Cache 布局', () => {
  it('静态块前置保 Cache，超出预算时按优先级裁剪且绝不裁剪 pinned 输出协议块', () => {
    const res = assembleMessages({
      staticBlocks: [
        { id: 'sys-core', role: 'system', content: '核心世界观设定。', priority: 90, pinned: true },
        {
          id: 'wb-extra',
          role: 'system',
          content: '很长的补充背景条目：' + '背景细节'.repeat(40),
          priority: 10,
        },
      ],
      history: [
        { role: 'user', content: '第一轮非常早的历史消息' + '填充内容'.repeat(20) },
        { role: 'assistant', content: '第一轮历史回复' + '填充内容'.repeat(20) },
        { role: 'user', content: '最新用户发言' },
      ],
      dynamicBlocks: [
        { id: 'mem-low', role: 'system', content: '低优先级回忆' + '细节'.repeat(30), priority: 5 },
        {
          id: 'output-contract',
          role: 'system',
          content: '必须严格按 JSON 输出动作。',
          priority: 100,
          pinned: true,
        },
      ],
      maxContextTokens: 80,
    });

    expect(res.droppedBlockIds).toContain('mem-low');
    expect(res.droppedBlockIds).not.toContain('output-contract');
    expect(res.droppedBlockIds).not.toContain('sys-core');
    expect(res.droppedHistoryCount).toBeGreaterThan(0);
    // 静态核心块居首，pinned 输出协议块完整保留在尾部
    expect(res.messages[0]?.content).toBe('核心世界观设定。');
    expect(res.messages[res.messages.length - 1]?.content).toBe('必须严格按 JSON 输出动作。');
  });

  it('开启 normalizeAlternating 时自动合并连续同角色消息', () => {
    const res = assembleMessages({
      history: [
        { role: 'user', content: '第一句' },
        { role: 'user', content: '补充一句' },
        { role: 'assistant', content: '收到' },
      ],
      normalizeAlternating: true,
    });
    expect(res.messages).toEqual([
      { role: 'user', content: '第一句\n\n补充一句' },
      { role: 'assistant', content: '收到' },
    ]);
  });
});

describe('严格 SSE 解析器', () => {
  it('正确重组跨单字节 chunk 截断的中文与 Emoji，兼容 CRLF 与心跳注释', async () => {
    const raw = utf8Bytes(
      ': keep-alive\r\nevent: delta\r\ndata: 你好世界🎉\r\n\r\ndata: [DONE]\n\n',
    );
    // 刻意按 1 字节切分，逼出所有多字节 UTF-8 跨块边界
    const singleBytes = Array.from(raw, (b) => new Uint8Array([b]));
    const events = [];
    for await (const evt of parseSseStream(chunksOf(singleBytes))) {
      events.push(evt);
    }
    expect(events).toEqual([
      { event: 'delta', data: '你好世界🎉' },
      { event: 'message', data: '[DONE]' },
    ]);
  });
});

describe('密钥脱敏清洗器', () => {
  it('彻底遮蔽 Bearer、sk-、AIza 与自定义密钥，防止日志和报错泄露', () => {
    const customSecret = 'my-super-secret-token-9981';
    const raw = `Authorization: Bearer sk-live1234567890 failed with key=${customSecret} and AIzaSyD1234567890abcdefg`;
    const cleaned = sanitizeText(raw, [customSecret]);
    expect(cleaned).not.toContain('sk-live1234567890');
    expect(cleaned).not.toContain(customSecret);
    expect(cleaned).not.toContain('AIzaSyD1234567890abcdefg');
    expect(cleaned).toContain(REDACTED_VALUE);

    const obj = sanitizeValue(
      { headers: { Authorization: 'Bearer sk-abc12345678' }, nested: { apiKey: customSecret } },
      [customSecret],
    );
    expect(obj.headers.Authorization).toBe(REDACTED_VALUE);
    expect(obj.nested.apiKey).toBe(REDACTED_VALUE);
  });
});

describe('LlmGateway 健壮性（重试、参数降级、断流检测、强取消、多协议路由）', () => {
  it('400/422 时逐级剥离 thinking -> response_format -> stream_options 后成功完成', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const transport: LlmHttpTransport = {
      async request(): Promise<HttpResponse> {
        throw new Error('unexpected non-stream call');
      },
      async stream(req: HttpRequest): Promise<HttpStreamResponse> {
        const parsed = JSON.parse(req.body ?? '{}') as Record<string, unknown>;
        bodies.push(parsed);

        if ('reasoning_effort' in parsed) {
          return {
            status: 400,
            headers: {},
            body: chunksOf([]),
            text: async () => 'unknown parameter: reasoning_effort',
          };
        }
        if ('response_format' in parsed) {
          return {
            status: 422,
            headers: {},
            body: chunksOf([]),
            text: async () => 'unsupported response_format',
          };
        }
        if ('stream_options' in parsed) {
          return {
            status: 400,
            headers: {},
            body: chunksOf([]),
            text: async () => 'unsupported stream_options',
          };
        }

        const sse = [
          'data: {"choices":[{"delta":{"content":"降级后"},"finish_reason":null}]}\n\n',
          'data: {"choices":[{"delta":{"content":"成功"},"finish_reason":"stop"}],"usage":{"prompt_tokens":120,"prompt_cache_hit_tokens":80,"completion_tokens":12}}\n\n',
          'data: [DONE]\n\n',
        ].join('');
        return {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
          body: chunksOf([utf8Bytes(sse)]),
          text: async () => sse,
        };
      },
    };

    const gateway = new LlmGateway({
      transport,
      router: new ProviderRouter({ providers: [makeProvider()], routes: [makeRoute()] }),
      resolveSecret: async () => 'sk-test-secret-0001',
      sleep: async () => undefined,
    });

    const deltas: string[] = [];
    const result = await gateway.stream({
      slot: 'chat_slot_1',
      messages: [{ role: 'user', content: '你好' }],
      params: { reasoningEffort: 'high', temperature: 0.7 },
      responseFormat: { type: 'json_object' },
      onDelta: (d) => {
        if (d.text) deltas.push(d.text);
      },
    });

    expect(result.text).toBe('降级后成功');
    expect(deltas).toEqual(['降级后', '成功']);
    expect(result.degradedParams).toEqual(['thinking', 'response_format', 'stream_options']);
    expect(result.attempts).toBe(4);
    expect(result.usage).toEqual({ inputTokens: 120, cachedTokens: 80, outputTokens: 12 });
    expect(bodies).toHaveLength(4);
  });

  it('429/503 按 Retry-After 与指数退避重试，且报错时脱敏绝不泄露密钥', async () => {
    const sleeps: number[] = [];
    let callCount = 0;
    const secret = 'sk-real-secret-999999';

    const transport: LlmHttpTransport = {
      async request(): Promise<HttpResponse> {
        callCount += 1;
        if (callCount === 1) {
          return { status: 429, headers: { 'retry-after': '2' }, text: async () => 'rate limited' };
        }
        if (callCount === 2) {
          return {
            status: 503,
            headers: {},
            text: async () => `upstream unavailable for ${secret}`,
          };
        }
        return {
          status: 200,
          headers: {},
          text: async () =>
            JSON.stringify({
              choices: [{ message: { content: '重试后成功' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 10, completion_tokens: 5 },
            }),
        };
      },
      async stream(): Promise<HttpStreamResponse> {
        throw new Error('unused');
      },
    };

    const gateway = new LlmGateway({
      transport,
      router: new ProviderRouter({ providers: [makeProvider()], routes: [makeRoute()] }),
      resolveSecret: async () => secret,
      retry: { maxRetries: 3, baseDelayMs: 500, maxDelayMs: 5000 },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0,
    });

    const res = await gateway.complete({
      slot: 'chat_slot_1',
      messages: [{ role: 'user', content: 'ping' }],
    });
    expect(res.text).toBe('重试后成功');
    expect(res.attempts).toBe(3);
    expect(sleeps).toEqual([2000, 1000]);

    // 持续 500 超过重试上限时，抛出的错误中绝不含密钥明文
    const failTransport: LlmHttpTransport = {
      async request(): Promise<HttpResponse> {
        return { status: 500, headers: {}, text: async () => `fatal auth ${secret}` };
      },
      async stream(): Promise<HttpStreamResponse> {
        throw new Error('unused');
      },
    };
    const failGateway = new LlmGateway({
      transport: failTransport,
      router: new ProviderRouter({ providers: [makeProvider()], routes: [makeRoute()] }),
      resolveSecret: async () => secret,
      retry: { maxRetries: 1, baseDelayMs: 10 },
      sleep: async () => undefined,
    });

    let caught: unknown;
    try {
      await failGateway.complete({ messages: [{ role: 'user', content: 'boom' }] });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(LlmHttpError);
    expect((caught as Error).message).not.toContain(secret);
    expect((caught as Error).message).toContain(REDACTED_VALUE);
  });

  it('流式响应在未收到 [DONE] 或 finish_reason 前断开时抛出 LlmStreamTruncatedError 并保留已收文本', async () => {
    const partialSse =
      'data: {"choices":[{"delta":{"content":"说到一半突"},"finish_reason":null}]}\n\n';
    const transport: LlmHttpTransport = {
      async request(): Promise<HttpResponse> {
        throw new Error('unused');
      },
      async stream(): Promise<HttpStreamResponse> {
        return {
          status: 200,
          headers: {},
          body: chunksOf([utf8Bytes(partialSse)]),
          text: async () => partialSse,
        };
      },
    };

    const gateway = new LlmGateway({
      transport,
      router: new ProviderRouter({ providers: [makeProvider()], routes: [makeRoute()] }),
      resolveSecret: async () => 'sk-test-secret-0002',
    });

    let caught: unknown;
    try {
      await gateway.stream({ messages: [{ role: 'user', content: '继续' }] });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(LlmStreamTruncatedError);
    expect((caught as LlmStreamTruncatedError).partialText).toBe('说到一半突');
  });

  it('流式半途取消立即抛 LlmAbortedError 且配合 SessionTurnLock 杜绝并发落库竞态', async () => {
    const lock = new SessionTurnLock();
    const lease = lock.acquire('sess-race');
    const received: string[] = [];
    let committed = false;

    const transport: LlmHttpTransport = {
      async request(): Promise<HttpResponse> {
        throw new Error('unused');
      },
      async stream(): Promise<HttpStreamResponse> {
        async function* slowStream(): AsyncGenerator<Uint8Array> {
          yield utf8Bytes(
            'data: {"choices":[{"delta":{"content":"前半句"},"finish_reason":null}]}\n\n',
          );
          // 模拟用户在第一个 chunk 到达后立即点击停止
          lease.abort('user clicked stop');
          yield utf8Bytes(
            'data: {"choices":[{"delta":{"content":"不该到达的后半句"},"finish_reason":"stop"}]}\n\n',
          );
        }
        return { status: 200, headers: {}, body: slowStream(), text: async () => '' };
      },
    };

    const gateway = new LlmGateway({
      transport,
      router: new ProviderRouter({ providers: [makeProvider()], routes: [makeRoute()] }),
      resolveSecret: async () => 'sk-test-secret-0003',
    });

    // 同会话锁尚未释放时，禁止新回合抢占
    expect(() => lock.acquire('sess-race')).toThrow();

    let caught: unknown;
    try {
      await gateway.stream({
        messages: [{ role: 'user', content: '开始' }],
        signal: lease.signal,
        onDelta: (d) => {
          if (d.text) received.push(d.text);
        },
      });
      committed = true;
    } catch (err) {
      caught = err;
    } finally {
      lease.release();
    }

    expect(caught).toBeInstanceOf(LlmAbortedError);
    expect(received).toEqual(['前半句']);
    expect(committed).toBe(false);
    expect(lock.isRunning('sess-race')).toBe(false);

    // 退避期触发 abort 也会瞬间中止，不等待完整退避时间
    const ctrl = createAbortController();
    const retryTransport: LlmHttpTransport = {
      async request(): Promise<HttpResponse> {
        setTimeout(() => ctrl.abort(), 5);
        return { status: 429, headers: {}, text: async () => 'slow down' };
      },
      async stream(): Promise<HttpStreamResponse> {
        throw new Error('unused');
      },
    };
    const retryGateway = new LlmGateway({
      transport: retryTransport,
      router: new ProviderRouter({ providers: [makeProvider()], routes: [makeRoute()] }),
      resolveSecret: async () => 'sk-test-secret-0004',
      retry: { maxRetries: 3, baseDelayMs: 5000 },
    });
    await expect(
      retryGateway.complete({ messages: [{ role: 'user', content: 'wait' }], signal: ctrl.signal }),
    ).rejects.toBeInstanceOf(LlmAbortedError);
  });

  it('Anthropic、Gemini 与 Ollama NDJSON 协议均走统一流式路由并准确解析缓存 Token', async () => {
    const anthropicProvider = makeProvider({
      id: 'prov-ant',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      secretRefId: 'sec-ant',
    });
    const geminiProvider = makeProvider({
      id: 'prov-gem',
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      secretRefId: 'sec-gem',
    });
    const ollamaProvider = makeProvider({
      id: 'prov-ollama',
      protocol: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      secretRefId: null,
    });

    const capturedUrls: string[] = [];
    const transport: LlmHttpTransport = {
      async request(): Promise<HttpResponse> {
        throw new Error('unused');
      },
      async stream(req: HttpRequest): Promise<HttpStreamResponse> {
        capturedUrls.push(req.url);
        if (req.url.includes('anthropic')) {
          const sse = [
            'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":50,"cache_read_input_tokens":30}}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"思路"}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"正文"}}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":15}}\n\n',
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ].join('');
          return {
            status: 200,
            headers: {},
            body: chunksOf([utf8Bytes(sse)]),
            text: async () => '',
          };
        }
        if (req.url.includes('generativelanguage')) {
          // 确认密钥未泄露在 URL 查询参数里
          expect(req.url).not.toContain('sec-gem-value');
          expect(req.headers?.['x-goog-api-key']).toBe('sec-gem-value');
          const sse =
            'data: {"candidates":[{"content":{"parts":[{"text":"Gemini回复"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":40,"cachedContentTokenCount":20,"candidatesTokenCount":9}}\n\n';
          return {
            status: 200,
            headers: {},
            body: chunksOf([utf8Bytes(sse)]),
            text: async () => '',
          };
        }
        // Ollama NDJSON
        const ndjson = [
          '{"message":{"role":"assistant","content":"本地"},"done":false}',
          '{"message":{"role":"assistant","content":"模型"},"done":true,"prompt_eval_count":22,"eval_count":8}',
        ].join('\n');
        return {
          status: 200,
          headers: {},
          body: chunksOf([utf8Bytes(ndjson)]),
          text: async () => '',
        };
      },
    };

    const gateway = new LlmGateway({
      transport,
      router: new ProviderRouter({
        providers: [anthropicProvider, geminiProvider, ollamaProvider],
        routes: [
          makeRoute({
            id: 'r1',
            slot: 'chat_slot_1',
            providerId: 'prov-ant',
            modelId: 'claude-test',
          }),
          makeRoute({
            id: 'r2',
            slot: 'chat_slot_2',
            providerId: 'prov-gem',
            modelId: 'gemini-test',
          }),
          makeRoute({
            id: 'r3',
            slot: 'chat_slot_3',
            providerId: 'prov-ollama',
            modelId: 'qwen-local',
          }),
        ],
      }),
      resolveSecret: async (id) => `${id}-value`,
    });

    const antRes = await gateway.stream({
      slot: 'chat_slot_1',
      messages: [
        { role: 'system', content: '系统设定' },
        { role: 'user', content: 'hi' },
      ],
    });
    expect(antRes.text).toBe('正文');
    expect(antRes.reasoning).toBe('思路');
    expect(antRes.usage).toEqual({ inputTokens: 50, cachedTokens: 30, outputTokens: 15 });

    const gemRes = await gateway.stream({
      slot: 'chat_slot_2',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(gemRes.text).toBe('Gemini回复');
    expect(gemRes.usage).toEqual({ inputTokens: 40, cachedTokens: 20, outputTokens: 9 });

    const ollRes = await gateway.stream({
      slot: 'chat_slot_3',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(ollRes.text).toBe('本地模型');
    expect(ollRes.usage).toEqual({ inputTokens: 22, cachedTokens: 0, outputTokens: 8 });
    expect(capturedUrls).toHaveLength(3);
  });
});
