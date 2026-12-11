import {
  SessionTurnLock,
  type HttpRequest,
  type HttpResponse,
  type Message,
  type ModelRoute,
  type Provider,
  type Session,
} from '@storyweave/core';
import { getPlatformCapabilities, MemoryStorage, type PlatformRuntime } from '@storyweave/platform';
import { describe, expect, it } from 'vitest';
import { MemoryJobRunner } from './memoryJobRunner';
import type { AppRuntime } from './runtime';

const NOW = 1_760_000_000_000;

function createMockRuntime(
  responder: (req: HttpRequest) => Promise<HttpResponse> | HttpResponse,
): AppRuntime {
  const storage = new MemoryStorage();
  const base: PlatformRuntime = {
    capabilities: getPlatformCapabilities('web'),
    storage,
    secrets: {
      async setSecret() {},
      async getSecret() {
        return undefined;
      },
      async deleteSecret() {},
      async hasSecret() {
        return false;
      },
      async listSecretIds() {
        return [];
      },
    },
    http: {
      async request(req) {
        return responder(req);
      },
      async stream() {
        throw new Error('memory summary should not stream');
      },
    },
    files: {
      putBlob: async () => ({
        id: 'blob_1',
        mimeType: 'image/png',
        size: 1,
        createdAt: NOW,
      }),
      getBlob: async () => undefined,
      deleteBlob: async () => {},
      listBlobIds: async () => [],
      gcOrphans: async () => [],
    },
  };
  return {
    ...base,
    turnLock: new SessionTurnLock(),
  };
}

async function seedLongSession(runtime: AppRuntime, messageCount: number): Promise<Session> {
  const provider: Provider = {
    id: 'prov_1',
    name: 'MockProvider',
    protocol: 'openai_compatible',
    baseUrl: 'https://mock.local/v1',
    secretRefId: null,
    defaultModel: 'main-chat',
    extraHeaders: {},
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const summaryRoute: ModelRoute = {
    id: 'route_summary',
    slot: 'memory_summary',
    providerId: provider.id,
    modelId: 'summary-fast',
    params: { stream: false },
    updatedAt: NOW,
  };

  let parentId: string | null = null;
  const msgs: Message[] = [];
  for (let i = 1; i <= messageCount; i += 1) {
    const id = `m_${i}`;
    msgs.push({
      id,
      sessionId: 'sess_long',
      parentId,
      activeChildId: i < messageCount ? `m_${i + 1}` : null,
      role: i % 2 === 1 ? 'user' : 'assistant',
      speakerCharacterId: null,
      swipes: [{ content: `第 ${i} 楼对话内容`, createdAt: NOW + i }],
      activeSwipeIndex: 0,
      visibility: { mode: 'public' },
      statusSnapshot: null,
      debugTraceId: null,
      createdAt: NOW + i,
      updatedAt: NOW + i,
    });
    parentId = id;
  }

  const session: Session = {
    id: 'sess_long',
    title: '长对话记忆补录测试',
    mode: 'quick',
    isGroup: false,
    personaId: null,
    characterIds: [],
    presetId: null,
    rulePackId: null,
    worldbookIds: [],
    uiTemplateId: null,
    activeRouteSlot: 'chat_slot_1',
    narrativeConfig: {
      enableRuleEngine: false,
      enablePrivateMemory: false,
      enableDirector: false,
      enableNarrator: false,
    },
    memoryConfig: {
      enabled: true,
      recentWindowSize: 4,
      summaryBatchSize: 2,
      retrievalTopK: 5,
      staticSummaryCount: 3,
      autoSummarize: true,
    },
    activeLeafMessageId: `m_${messageCount}`,
    createdAt: NOW,
    updatedAt: NOW,
  };

  await runtime.storage.transaction(
    ['providers', 'model_routes', 'sessions', 'messages'],
    'readwrite',
    async (tx) => {
      await tx.put('providers', provider);
      await tx.put('model_routes', summaryRoute);
      await tx.put('sessions', { ...session, activeLeafMessageId: null });
      for (const m of msgs) {
        await tx.put('messages', { ...m, activeChildId: null });
      }
      for (const m of msgs) {
        if (m.activeChildId) await tx.put('messages', m);
      }
      await tx.put('sessions', session);
    },
  );
  return session;
}

describe('MemoryJobRunner 后台并发补录与四重事务防脏写测试', () => {
  it('使用 memory_summary 槽位并发补录、不占用主聊天 turnLock 且二次运行幂等不重复', async () => {
    let callCount = 0;
    let turnLockWasFreeDuringSummary = false;

    const runtime = createMockRuntime(async (req) => {
      callCount += 1;
      turnLockWasFreeDuringSummary = !runtime.turnLock.isRunning('sess_long');
      const body = JSON.parse(req.body ?? '{}') as { model?: string };
      expect(body.model).toBe('summary-fast');
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        async text() {
          return JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    summary: `第 ${callCount} 批阶段总结`,
                    keywords: ['线索', '雨夜'],
                    facts: [
                      { content: `关键事实 ${callCount}`, keywords: ['关键'], importance: 8 },
                    ],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 45 },
          });
        },
      };
    });

    await seedLongSession(runtime, 8);
    const runner = new MemoryJobRunner(runtime);

    // 8 楼 - 保留窗口 4 楼 = 4 条旧楼层，每批 2 条 => 应处理 2 批次生成 4 条记忆
    const first = await runner.runSessionSummary('sess_long', {
      forceFlushPartial: false,
      autoOnly: true,
    });
    expect(turnLockWasFreeDuringSummary).toBe(true);
    expect(first.aborted).toBe(false);
    expect(first.batchesProcessed).toBe(2);
    expect(first.addedMemories).toHaveLength(4);

    // 验证落盘 memories 与 usage_logs(category: 'memory')
    const dbCheck = await runtime.storage.transaction(
      ['memories', 'usage_logs'],
      'readonly',
      async (tx) => ({
        memories: await tx.query('memories', (m) => m.sessionId === 'sess_long'),
        usages: await tx.getAll('usage_logs'),
      }),
    );
    expect(dbCheck.memories).toHaveLength(4);
    expect(dbCheck.usages).toHaveLength(2);
    expect(dbCheck.usages.every((u) => u.category === 'memory')).toBe(true);

    // 二次运行应幂等跳过，不再重复调用 LLM
    const second = await runner.runSessionSummary('sess_long', {
      forceFlushPartial: true,
      autoOnly: false,
    });
    expect(second.batchesProcessed).toBe(0);
    expect(second.addedMemories).toHaveLength(0);
    expect(callCount).toBe(2);
  });

  it('防脏写回归：摘要等待返回期间若源消息被删除，事务校验拦截绝不写入孤儿记忆', async () => {
    let releaseResponse!: () => void;
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });

    const runtime = createMockRuntime(async () => {
      await responseGate;
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        async text() {
          return JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    summary: '不应落盘的过期总结',
                    keywords: ['过期'],
                    facts: [],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 60, completion_tokens: 20 },
          });
        },
      };
    });

    await seedLongSession(runtime, 6);
    const runner = new MemoryJobRunner(runtime);

    // 启动后台补录（覆盖 m_1, m_2）
    const pendingJob = runner.runSessionSummary('sess_long', { forceFlushPartial: false });

    // 在摘要 LLM 尚未返回前，模拟用户删除了第 1 楼源消息（绕过 cancel，测试纯事务防线！）
    await runtime.storage.transaction(['messages'], 'readwrite', async (tx) => {
      await tx.delete('messages', 'm_1');
    });

    // 放行 LLM 响应
    releaseResponse();
    const res = await pendingJob;

    expect(res.addedMemories).toHaveLength(0);
    const storedMems = await runtime.storage.transaction(['memories'], 'readonly', (tx) =>
      tx.getAll('memories'),
    );
    expect(storedMems).toHaveLength(0);
  });
});
