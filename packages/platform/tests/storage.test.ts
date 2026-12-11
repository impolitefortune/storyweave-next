import { describe, expect, it } from 'vitest';
import type { Memory, Message, Session, TurnTrace, UsageLog } from '@storyweave/core';
import {
  ForeignKeyViolationError,
  IndexedDbStorage,
  MemoryStorage,
  SQLITE_MIGRATIONS,
  StorageValidationError,
  TABLE_NAMES,
} from '@storyweave/platform';

const NOW = 1_730_000_000_000;

function makeSession(id: string): Session {
  return {
    id,
    title: `会话 ${id}`,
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
      enableRuleEngine: true,
      enablePrivateMemory: false,
      enableDirector: false,
      enableNarrator: false,
    },
    activeLeafMessageId: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeMessage(id: string, sessionId: string, parentId: string | null = null): Message {
  return {
    id,
    sessionId,
    parentId,
    activeChildId: null,
    role: 'user',
    speakerCharacterId: null,
    swipes: [{ content: `消息 ${id}`, createdAt: NOW }],
    activeSwipeIndex: 0,
    visibility: { mode: 'public' },
    statusSnapshot: null,
    debugTraceId: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeMemory(id: string, sessionId: string): Memory {
  return {
    id,
    sessionId,
    ownerCharacterId: null,
    kind: 'fact',
    content: '主角拾获一把铜钥匙',
    keywords: ['钥匙'],
    sourceMessageIds: [],
    importance: 7,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeTrace(id: string, sessionId: string, createdAt: number): TurnTrace {
  return {
    id,
    sessionId,
    messageId: null,
    requestMessages: [{ role: 'user', content: 'hi' }],
    matchedWorldbookEntryIds: [],
    ruleSettlement: null,
    agentLogs: [],
    createdAt,
  };
}

function makeUsage(id: string, sessionId: string | null): UsageLog {
  return {
    id,
    sessionId,
    providerId: 'prov-1',
    modelId: 'model-1',
    category: 'chat',
    inputTokens: 100,
    cachedTokens: 50,
    outputTokens: 30,
    latencyMs: 420,
    createdAt: NOW,
  };
}

/** 轻量内存 IDBFactory 模拟器，用于实测 IndexedDbStorage 建表、级联与原生 abort 回滚路径 */
function createMockIdbFactory(): IDBFactory {
  const dbs = new Map<string, Map<string, Map<string, unknown>>>();

  const makeReq = <T>(executor: () => T): IDBRequest<T> => {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    };
    queueMicrotask(() => {
      try {
        req.result = executor();
        req.onsuccess?.({} as Event);
      } catch (e) {
        req.error = e as DOMException;
        req.onerror?.({} as Event);
      }
    });
    return req as unknown as IDBRequest<T>;
  };

  return {
    open(name: string): IDBOpenDBRequest {
      let tables = dbs.get(name);
      const isNew = !tables;
      if (!tables) {
        tables = new Map();
        dbs.set(name, tables);
      }
      const dbTables = tables;
      const storeIndexes = new Map<string, Set<string>>();

      const fakeDb = {
        objectStoreNames: {
          contains: (storeName: string) => dbTables.has(storeName),
        },
        createObjectStore: (storeName: string) => {
          if (!dbTables.has(storeName)) dbTables.set(storeName, new Map());
          if (!storeIndexes.has(storeName)) storeIndexes.set(storeName, new Set());
          return {
            indexNames: {
              contains: (idx: string) => storeIndexes.get(storeName)!.has(idx),
            },
            createIndex: (idx: string) => {
              storeIndexes.get(storeName)!.add(idx);
            },
          };
        },
        close: () => undefined,
        transaction: (storeNames: string[]) => {
          // 事务开始前快照，支持 abort 时原子回滚
          const snapshots = new Map<string, Map<string, unknown>>();
          for (const s of storeNames) {
            const orig = dbTables.get(s) ?? new Map<string, unknown>();
            snapshots.set(s, new Map(structuredClone([...orig.entries()])));
          }

          let pendingOps = 0;
          let aborted = false;
          let completed = false;

          const txObj = {
            error: null as DOMException | null,
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            abort: () => {
              if (aborted || completed) return;
              aborted = true;
              for (const [s, snap] of snapshots.entries()) {
                dbTables.set(s, snap);
              }
              queueMicrotask(() => txObj.onabort?.());
            },
            objectStore: (storeName: string) => {
              if (!snapshots.has(storeName)) {
                throw new Error(`Store ${storeName} 未纳入事务范围`);
              }
              const track = <T>(fn: () => T): IDBRequest<T> => {
                pendingOps += 1;
                const req = makeReq(fn);
                const origSuccess = req.onsuccess;
                void origSuccess;
                queueMicrotask(() => {
                  pendingOps -= 1;
                  if (pendingOps === 0 && !aborted && !completed) {
                    setTimeout(() => {
                      if (pendingOps === 0 && !aborted && !completed) {
                        completed = true;
                        txObj.oncomplete?.();
                      }
                    }, 0);
                  }
                });
                return req;
              };
              const getMap = () => dbTables.get(storeName)!;
              return {
                get: (id: string) => track(() => structuredClone(getMap().get(id))),
                getAll: () => track(() => structuredClone([...getMap().values()])),
                put: (val: Record<string, unknown>) =>
                  track(() => {
                    getMap().set(String(val['id']), structuredClone(val));
                    return val['id'];
                  }),
                delete: (id: string) =>
                  track(() => {
                    getMap().delete(id);
                    return undefined;
                  }),
              };
            },
          };

          setTimeout(() => {
            if (pendingOps === 0 && !aborted && !completed) {
              completed = true;
              txObj.oncomplete?.();
            }
          }, 1);

          return txObj as unknown as IDBTransaction;
        },
      };

      const openReq = {
        result: fakeDb,
        error: null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      queueMicrotask(() => {
        if (isNew) openReq.onupgradeneeded?.();
        openReq.onsuccess?.();
      });
      return openReq as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

describe('规范化 SQLite DDL 迁移基线', () => {
  it('启用 PRAGMA foreign_keys = ON 并包含全部 16 张强约束表', () => {
    const v1 = SQLITE_MIGRATIONS[0]!;
    expect(v1.version).toBe(1);
    expect(v1.statements[0]).toBe('PRAGMA foreign_keys = ON;');
    const joined = v1.statements.join('\n');
    for (const table of TABLE_NAMES) {
      expect(joined).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
    expect(joined).toContain('ON DELETE CASCADE');
    expect(joined).toContain('ON DELETE SET NULL');
  });
});

describe.each([
  ['MemoryStorage', () => new MemoryStorage()],
  [
    'IndexedDbStorage (MockIDB)',
    () =>
      new IndexedDbStorage({
        dbName: `test-db-${Math.random()}`,
        idbFactory: createMockIdbFactory(),
      }),
  ],
])('%s 事务原子性、外键约束与级联行为', (_label, createStorage) => {
  it('事务中途抛错时完整回滚，绝不残留半成品脏数据', async () => {
    const storage = createStorage();
    await storage.init();

    await expect(
      storage.transaction(['sessions', 'messages'], 'readwrite', async (tx) => {
        await tx.put('sessions', makeSession('sess-rollback'));
        await tx.put('messages', makeMessage('msg-1', 'sess-rollback'));
        throw new Error('模拟落库中途崩溃');
      }),
    ).rejects.toThrow('模拟落库中途崩溃');

    const [sessions, messages] = await storage.transaction(
      ['sessions', 'messages'],
      'readonly',
      async (tx) => [await tx.getAll('sessions'), await tx.getAll('messages')] as const,
    );
    expect(sessions).toHaveLength(0);
    expect(messages).toHaveLength(0);
    await storage.close();
  });

  it('拒绝悬空外键写入与非法 Zod 数据并自动回滚', async () => {
    const storage = createStorage();
    await storage.init();

    // 指向不存在 sessionId 的消息必须抛出 ForeignKeyViolationError
    await expect(
      storage.transaction(['messages'], 'readwrite', async (tx) => {
        await tx.put('messages', makeMessage('msg-orphan', 'sess-missing'));
      }),
    ).rejects.toBeInstanceOf(ForeignKeyViolationError);

    // Provider 偷偷夹带明文 apiKey 必须被 StorageValidationError 拦截
    await expect(
      storage.transaction(['providers'], 'readwrite', async (tx) => {
        await tx.put('providers', {
          id: 'p1',
          name: 'Bad',
          protocol: 'openai_compatible',
          baseUrl: 'https://example.com',
          secretRefId: null,
          defaultModel: 'm',
          extraHeaders: {},
          enabled: true,
          createdAt: NOW,
          updatedAt: NOW,
          // @ts-expect-error 刻意注入非法字段验证运行时边界拦截
          apiKey: 'sk-should-reject',
        });
      }),
    ).rejects.toBeInstanceOf(StorageValidationError);

    await storage.close();
  });

  it('删除 Session 时严格 CASCADE 清理 messages/memories/turn_traces 且对 usage_logs 执行 SET_NULL', async () => {
    const storage = createStorage();
    await storage.init();

    await storage.transaction(
      ['sessions', 'messages', 'memories', 'turn_traces', 'usage_logs'],
      'readwrite',
      async (tx) => {
        await tx.put('sessions', makeSession('sess-1'));
        await tx.put('messages', makeMessage('m1', 'sess-1', null));
        await tx.put('messages', makeMessage('m2', 'sess-1', 'm1'));
        await tx.put('memories', makeMemory('mem-1', 'sess-1'));
        await tx.put('turn_traces', makeTrace('tr-1', 'sess-1', NOW + 1));
        await tx.put('turn_traces', makeTrace('tr-2', 'sess-1', NOW + 2));
        await tx.put('turn_traces', makeTrace('tr-3', 'sess-1', NOW + 3));
        await tx.put('usage_logs', makeUsage('u-1', 'sess-1'));
      },
    );

    // 先验证按上限裁剪 turn_traces 只保留最新 1 条
    const pruned = await storage.pruneTurnTraces('sess-1', 1);
    expect(pruned).toBe(2);
    const remainingTraces = await storage.transaction(['turn_traces'], 'readonly', (tx) =>
      tx.getAll('turn_traces'),
    );
    expect(remainingTraces.map((t) => t.id)).toEqual(['tr-3']);

    // 删除会话后，子表级联清空，用量日志保留但 sessionId 置为 null
    await storage.transaction(['sessions'], 'readwrite', async (tx) => {
      await tx.delete('sessions', 'sess-1');
    });

    await storage.transaction(
      ['sessions', 'messages', 'memories', 'turn_traces', 'usage_logs'],
      'readonly',
      async (tx) => {
        expect(await tx.getAll('sessions')).toHaveLength(0);
        expect(await tx.getAll('messages')).toHaveLength(0);
        expect(await tx.getAll('memories')).toHaveLength(0);
        expect(await tx.getAll('turn_traces')).toHaveLength(0);
        const usages = await tx.getAll('usage_logs');
        expect(usages).toHaveLength(1);
        expect(usages[0]?.sessionId).toBeNull();
      },
    );

    await storage.close();
  });
});
