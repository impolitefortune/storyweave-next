import { describe, expect, it } from 'vitest';
import type { ModelRoute, Provider } from '@storyweave/core';
import {
  createAbortController,
  LlmAbortedError,
  LlmGateway,
  ProviderRouter,
} from '@storyweave/core';
import {
  FetchHttpClient,
  MemoryBlobKvBackend,
  MemorySecretKvBackend,
  MemoryStorage,
  WebFileStore,
  WebSecretStore,
} from '@storyweave/platform';

const NOW = 1_730_000_000_000;

describe('WebSecretStore (WebCrypto AES-256-GCM 密钥保险箱)', () => {
  it('使用不可导出主密钥对 API Key 加密存储，持久化后端绝不含明文', async () => {
    const kv = new MemorySecretKvBackend();
    const secrets = new WebSecretStore({ backend: kv });

    const plaintext = 'sk-secret-key-alpha-2026';
    await secrets.setSecret('prov-ds-key', plaintext);
    expect(await secrets.hasSecret('prov-ds-key')).toBe(true);
    expect(await secrets.getSecret('prov-ds-key')).toBe(plaintext);
    expect(await secrets.listSecretIds()).toEqual(['prov-ds-key']);

    // 检查底层持久化存储中绝不包含明文
    const rawEnvelope = await kv.get<{ iv: number[]; ciphertext: number[]; algorithm: string }>(
      'prov-ds-key',
    );
    expect(rawEnvelope?.algorithm).toBe('AES-GCM');
    expect(JSON.stringify(rawEnvelope)).not.toContain(plaintext);

    // 确认主密钥不可导出（extractable === false）
    const masterKey = await kv.get<CryptoKey>('__storyweave_master_key__');
    expect(masterKey).toBeDefined();
    expect(masterKey?.extractable).toBe(false);
    await expect(globalThis.crypto.subtle.exportKey('raw', masterKey!)).rejects.toThrow();

    // 相同明文二次写入必须使用全新随机 IV，产出不同密文
    await secrets.setSecret('prov-ds-key-2', plaintext);
    const env2 = await kv.get<{ iv: number[]; ciphertext: number[] }>('prov-ds-key-2');
    expect(env2?.iv).not.toEqual(rawEnvelope?.iv);
    expect(env2?.ciphertext).not.toEqual(rawEnvelope?.ciphertext);

    // 拒绝非法内部保留键名
    await expect(secrets.setSecret('__storyweave_master_key__', 'hack')).rejects.toThrow();

    await secrets.deleteSecret('prov-ds-key');
    expect(await secrets.getSecret('prov-ds-key')).toBeUndefined();
  });
});

describe('FetchHttpClient + LlmGateway + MemoryStorage 端到端 Mock SSE 验证', () => {
  it('完整流式生成、半途取消不写脏数据与密钥隔离联调', async () => {
    const storage = new MemoryStorage();
    await storage.init();
    const secrets = new WebSecretStore({ backend: new MemorySecretKvBackend() });
    await secrets.setSecret('sec-mock', 'sk-e2e-mock-secret-001');

    const provider: Provider = {
      id: 'prov-mock',
      name: 'Mock SSE Node',
      protocol: 'openai_compatible',
      baseUrl: 'https://mock.local/v1',
      secretRefId: 'sec-mock',
      defaultModel: 'mock-rp-1',
      extraHeaders: {},
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const route: ModelRoute = {
      id: 'route-chat-1',
      slot: 'chat_slot_1',
      providerId: provider.id,
      modelId: 'mock-rp-1',
      params: { stream: true, temperature: 0.8 },
      updatedAt: NOW,
    };

    await storage.transaction(['providers', 'model_routes'], 'readwrite', async (tx) => {
      await tx.put('providers', provider);
      await tx.put('model_routes', route);
    });

    let cancelCount = 0;
    const http = new FetchHttpClient({
      fetchImpl: async (_url, init) => {
        expect((init?.headers as Record<string, string>)['Authorization']).toBe(
          'Bearer sk-e2e-mock-secret-001',
        );
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ content: string }>;
        };
        const userText = body.messages[body.messages.length - 1]?.content ?? '';

        if (userText === 'cancel-midway') {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"choices":[{"delta":{"content":"一半"},"finish_reason":null}]}\n\n',
                ),
              );
            },
            cancel() {
              cancelCount += 1;
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          });
        }

        const sse = [
          'data: {"choices":[{"delta":{"content":"欢迎来到"},"finish_reason":null}]}\n\n',
          'data: {"choices":[{"delta":{"content":"星港酒馆。"},"finish_reason":"stop"}],"usage":{"prompt_tokens":32,"prompt_tokens_details":{"cached_tokens":16},"completion_tokens":11}}\n\n',
          'data: [DONE]\n\n',
        ].join('');
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sse));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      },
    });

    const router = new ProviderRouter(async () =>
      storage.transaction(['providers', 'model_routes'], 'readonly', async (tx) => ({
        providers: await tx.getAll('providers'),
        routes: await tx.getAll('model_routes'),
      })),
    );
    const gateway = new LlmGateway({
      transport: http,
      router,
      resolveSecret: (id) => secrets.getSecret(id),
    });

    // 1) 正常流式生成
    const chunks: string[] = [];
    const ok = await gateway.stream({
      slot: 'chat_slot_1',
      messages: [{ role: 'user', content: '进入酒馆' }],
      onDelta: (d) => {
        if (d.text) chunks.push(d.text);
      },
    });
    expect(ok.text).toBe('欢迎来到星港酒馆。');
    expect(chunks).toEqual(['欢迎来到', '星港酒馆。']);
    expect(ok.usage).toEqual({ inputTokens: 32, cachedTokens: 16, outputTokens: 11 });

    // 2) 半途取消必须立即 cancel 底层 ReadableStream，且不落脏消息
    const ctrl = createAbortController();
    await expect(
      gateway.stream({
        slot: 'chat_slot_1',
        messages: [{ role: 'user', content: 'cancel-midway' }],
        signal: ctrl.signal,
        onDelta: () => {
          ctrl.abort('stop-now');
        },
      }),
    ).rejects.toBeInstanceOf(LlmAbortedError);
    expect(cancelCount).toBe(1);
    const savedMsgs = await storage.transaction(['messages'], 'readonly', (tx) =>
      tx.getAll('messages'),
    );
    expect(savedMsgs).toHaveLength(0);
  });
});

describe('WebFileStore (图片压缩与孤儿文件 GC)', () => {
  it('支持图片异步压缩回调并可精准清理未被实体引用的孤儿 Blob', async () => {
    const fileStore = new WebFileStore({
      backend: new MemoryBlobKvBackend(),
      compressor: async (input) => ({
        data: input.data.slice(0, 4),
        mimeType: 'image/webp',
      }),
    });

    const m1 = await fileStore.putBlob({
      id: 'avatar-used',
      data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
      mimeType: 'image/png',
      filename: 'hero.png',
    });
    expect(m1.mimeType).toBe('image/webp');
    expect(m1.size).toBe(4);

    await fileStore.putBlob({
      id: 'avatar-orphan',
      data: new Uint8Array([9, 9, 9, 9, 9]),
      mimeType: 'image/png',
    });

    const deleted = await fileStore.gcOrphans(new Set(['avatar-used']));
    expect(deleted).toEqual(['avatar-orphan']);
    expect(await fileStore.listBlobIds()).toEqual(['avatar-used']);
    expect(await fileStore.getBlob('avatar-orphan')).toBeUndefined();
    expect((await fileStore.getBlob('avatar-used'))?.data).toEqual(new Uint8Array([1, 2, 3, 4]));
  });
});
