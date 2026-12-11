import { describe, expect, it } from 'vitest';
import {
  createAbortController,
  executeMemorySummaryBatch,
  extractSearchTerms,
  LlmAbortedError,
  LlmGateway,
  planIncrementalSummaryBatches,
  prepareLayeredMemoryContext,
  ProviderRouter,
  retrieveRelevantMemories,
  type Character,
  type HttpRequest,
  type HttpResponse,
  type LlmHttpTransport,
  type Memory,
  type Message,
  type ModelRoute,
  type Provider,
  type Session,
} from '../src/index.js';

const NOW = 1_760_000_000_000;

function makeMessage(
  id: string,
  role: 'user' | 'assistant',
  content: string,
  extra?: Partial<Message>,
): Message {
  return {
    id,
    sessionId: 'sess_mem',
    parentId: null,
    activeChildId: null,
    role,
    speakerCharacterId: role === 'assistant' ? 'char_a' : null,
    swipes: [{ content, createdAt: NOW }],
    activeSwipeIndex: 0,
    visibility: { mode: 'public' },
    statusSnapshot: null,
    debugTraceId: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...extra,
  };
}

function makeMemory(id: string, content: string, extra?: Partial<Memory>): Memory {
  return {
    id,
    sessionId: 'sess_mem',
    ownerCharacterId: null,
    kind: 'fact',
    content,
    keywords: [],
    sourceMessageIds: [],
    importance: 5,
    pinned: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...extra,
  };
}

describe('Phase 5.1 分层增量记忆系统与零命中回归验证', () => {
  it('中英文分词器过滤停用词并准确抽取实词与 2-gram', () => {
    const terms = extractSearchTerms('我们在图书馆找到了 SilverKey_01 与古老钟楼的秘密');
    expect(terms).toContain('silverkey_01');
    expect(terms).toContain('图书');
    expect(terms).toContain('钟楼');
    expect(terms).not.toContain('我们');
    expect(terms).not.toContain('的');
  });

  it('回归修复旧版 P0 缺陷：零关键词命中时严格返回空数组，绝不靠高重要度填满 topK', () => {
    const memories: Memory[] = [
      makeMemory('m1', '港口的灯塔每晚十点准时熄灭。', {
        keywords: ['港口', '灯塔'],
        importance: 10,
      }),
      makeMemory('m2', '铁匠铺老板名叫老周，擅长锻造寒铁长剑。', {
        keywords: ['铁匠铺', '寒铁'],
        importance: 10,
      }),
      makeMemory('m3', '北境雪山深处埋藏着远古冰晶。', {
        keywords: ['雪山', '冰晶'],
        importance: 9,
      }),
    ];

    // 查询词与全部记忆均无词面重合
    const zeroHits = retrieveRelevantMemories({
      memories,
      queryText: '今天中午吃番茄炒蛋配米饭吧',
      topK: 5,
      now: NOW,
    });
    expect(zeroHits).toEqual([]);

    // 仅含停用词或空白也必须返回空数组
    expect(
      retrieveRelevantMemories({
        memories,
        queryText: '什么 怎么 因为 所以 the and',
        topK: 5,
        now: NOW,
      }),
    ).toEqual([]);
  });

  it('相关性检索按关键词权重与词面重合度排序，并严格隔离其他角色私有记忆', () => {
    const memories: Memory[] = [
      makeMemory('m_body', '昨夜路过旧钟楼时听见齿轮转动声。', { keywords: [], importance: 5 }),
      makeMemory('m_kw', '石碑刻着关于钟楼地下室入口的铭文。', {
        keywords: ['钟楼', '地下室'],
        importance: 5,
      }),
      makeMemory('m_priv_a', '林雾偷偷藏起了钟楼密室的青铜钥匙。', {
        ownerCharacterId: 'char_a',
        keywords: ['钟楼', '青铜钥匙'],
        importance: 10,
      }),
    ];

    // 角色 B 搜索「钟楼 青铜钥匙」绝不能命中角色 A 的私有记忆
    const hitsForB = retrieveRelevantMemories({
      memories,
      queryText: '我们去调查钟楼和青铜钥匙吧',
      topK: 5,
      viewerCharacterId: 'char_b',
      enablePrivateMemory: true,
      now: NOW,
    });
    expect(hitsForB.map((h) => h.memory.id)).toEqual(['m_kw', 'm_body']);
    expect(hitsForB.some((h) => h.memory.id === 'm_priv_a')).toBe(false);

    // 角色 A 可以命中自己的私有记忆，且排在最前
    const hitsForA = retrieveRelevantMemories({
      memories,
      queryText: '钟楼青铜钥匙在哪',
      topK: 5,
      viewerCharacterId: 'char_a',
      enablePrivateMemory: true,
      now: NOW,
    });
    expect(hitsForA[0]?.memory.id).toBe('m_priv_a');
    expect(hitsForA[0]?.matchedTerms.length).toBeGreaterThan(0);
  });

  it('prepareLayeredMemoryContext 正确执行滑动窗口裁剪、静态前缀缓存分层与动态零污染召回', () => {
    const history: Message[] = Array.from({ length: 10 }, (_, idx) =>
      makeMessage(`msg_${idx + 1}`, idx % 2 === 0 ? 'user' : 'assistant', `第 ${idx + 1} 楼剧情`),
    );
    const memories: Memory[] = [
      makeMemory('sum_1', '第 1-4 楼阶段摘要：众人在雨夜抵达旅店。', {
        kind: 'summary',
        turnRange: { startFloor: 1, endFloor: 4 },
        createdAt: NOW - 3000,
      }),
      makeMemory('pin_1', '世界法则：黑雾降临后严禁点燃明火。', {
        kind: 'fact',
        pinned: true,
        createdAt: NOW - 2000,
      }),
      makeMemory('fact_hit', '旅店地窖藏着一枚刻有星纹的银币。', {
        kind: 'fact',
        keywords: ['地窖', '银币'],
        createdAt: NOW - 1000,
      }),
      makeMemory('fact_irrelevant', '城南面包房每天清晨烤制羊角包。', {
        kind: 'fact',
        keywords: ['面包房', '羊角包'],
        importance: 10,
        createdAt: NOW - 500,
      }),
    ];

    const res = prepareLayeredMemoryContext({
      historyMessages: history,
      allMemories: memories,
      userInput: '我们下地窖找那枚银币吧',
      config: {
        enabled: true,
        recentWindowSize: 4,
        summaryBatchSize: 4,
        retrievalTopK: 5,
        staticSummaryCount: 2,
        autoSummarize: true,
      },
      viewerCharacterId: null,
      now: NOW,
    });

    // 滑动窗口严格只保留最近 4 楼，折起前 6 楼
    expect(res.windowedMessages.map((m) => m.id)).toEqual(['msg_7', 'msg_8', 'msg_9', 'msg_10']);
    expect(res.droppedOldMessageCount).toBe(6);

    // 静态前缀包含钉住记忆 + 阶段摘要，不含未钉住的普通事实
    expect(res.staticMemoryIds).toEqual(['pin_1', 'sum_1']);
    expect(res.staticMemoryLines.join('\n')).toContain('黑雾降临');
    expect(res.staticMemoryLines.join('\n')).toContain('第1-4楼');

    // 动态召回仅命中 fact_hit，严禁召回高重要度但无关的 fact_irrelevant，且不重复召回静态区记忆
    expect(res.retrievedHits.map((h) => h.memory.id)).toEqual(['fact_hit']);
    expect(res.dynamicMemoryBlock?.content).toContain('星纹的银币');
    expect(res.dynamicMemoryBlock?.content).not.toContain('羊角包');

    // 零命中时 dynamicMemoryBlock 必须为 null
    const zeroRes = prepareLayeredMemoryContext({
      historyMessages: history,
      allMemories: memories,
      userInput: '天气不错，发会呆。',
      config: { enabled: true, recentWindowSize: 4, retrievalTopK: 5 },
      now: NOW,
    });
    expect(zeroRes.retrievedHits).toEqual([]);
    expect(zeroRes.dynamicMemoryBlock).toBeNull();
  });

  it('planIncrementalSummaryBatches 按可见性分桶且跳过已归档旧楼层，绝不将私密剧情混入公开摘要', () => {
    const history: Message[] = [
      makeMessage('m1', 'user', '公开第1楼'),
      makeMessage('m2', 'assistant', '公开第2楼'),
      makeMessage('m3', 'user', '私密第3楼（仅A可见）', {
        visibility: { mode: 'private', visibleToCharacterIds: ['char_a'] },
      }),
      makeMessage('m4', 'assistant', '私密第4楼（仅A可见）', {
        visibility: { mode: 'private', visibleToCharacterIds: ['char_a'] },
      }),
      makeMessage('m5', 'user', '公开第5楼'),
      makeMessage('m6', 'assistant', '公开第6楼'),
      // 以下 4 条在 recentWindowSize=4 窗口内
      makeMessage('m7', 'user', '近期7'),
      makeMessage('m8', 'assistant', '近期8'),
      makeMessage('m9', 'user', '近期9'),
      makeMessage('m10', 'assistant', '近期10'),
    ];

    const existingSummaries: Memory[] = [
      makeMemory('sum_old', '已总结第1-2楼', {
        kind: 'summary',
        sourceMessageIds: ['m1', 'm2'],
      }),
    ];

    const plan = planIncrementalSummaryBatches({
      historyMessages: history,
      existingMemories: existingSummaries,
      config: { recentWindowSize: 4, summaryBatchSize: 2 },
      enablePrivateMemory: true,
      forceFlushPartial: false,
    });

    expect(plan.outOfWindowCount).toBe(6);
    expect(plan.coveredMessageCount).toBe(2);
    expect(plan.pendingMessageCount).toBe(4);
    expect(plan.batches).toHaveLength(2);

    const publicBatch = plan.batches.find((b) => b.ownerCharacterId === null);
    const privBatch = plan.batches.find((b) => b.ownerCharacterId === 'char_a');
    expect(publicBatch?.items.map((x) => x.message.id)).toEqual(['m5', 'm6']);
    expect(privBatch?.items.map((x) => x.message.id)).toEqual(['m3', 'm4']);
  });

  it('executeMemorySummaryBatch 路由至 memory_summary 专用槽位、生成结构化记忆并支持强取消', async () => {
    const provider: Provider = {
      id: 'prov_sum',
      name: 'SummaryProvider',
      protocol: 'openai_compatible',
      baseUrl: 'https://mock.local/v1',
      secretRefId: null,
      defaultModel: 'main-model',
      extraHeaders: {},
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const routes: ModelRoute[] = [
      {
        id: 'route_main',
        slot: 'chat_slot_1',
        providerId: provider.id,
        modelId: 'main-model',
        params: { stream: true },
        updatedAt: NOW,
      },
      {
        id: 'route_mem',
        slot: 'memory_summary',
        providerId: provider.id,
        modelId: 'fast-summary-model',
        params: { stream: false, temperature: 0.2 },
        updatedAt: NOW,
      },
    ];

    let capturedModel = '';
    const transport: LlmHttpTransport = {
      async request(req: HttpRequest): Promise<HttpResponse> {
        const body = JSON.parse(req.body ?? '{}') as { model?: string };
        capturedModel = body.model ?? '';
        const payload = JSON.stringify({
          summary: '玩家与沈墨在雨夜古书店核对了旧账本，得知青铜匣下落。',
          keywords: ['古书店', '旧账本', '青铜匣'],
          facts: [
            {
              content: '沈墨承诺次日清晨带玩家前往城西典当行查访青铜匣。',
              keywords: ['典当行', '青铜匣'],
              importance: 8,
            },
          ],
        });
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          async text() {
            return JSON.stringify({
              choices: [{ message: { content: payload }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 180, completion_tokens: 90 },
            });
          },
        };
      },
      async stream() {
        throw new Error('摘要不应调用流式接口');
      },
    };

    const gateway = new LlmGateway({
      transport,
      router: new ProviderRouter(() => ({ providers: [provider], routes })),
      resolveSecret: async () => undefined,
    });

    const session: Session = {
      id: 'sess_mem',
      title: '测试会话',
      mode: 'quick',
      isGroup: false,
      personaId: null,
      characterIds: ['char_a'],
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
      activeLeafMessageId: null,
      createdAt: NOW,
      updatedAt: NOW,
    };

    const charA: Character = {
      id: 'char_a',
      name: '沈墨',
      description: '',
      personality: '',
      scenario: '',
      firstMessage: '',
      alternateGreetings: [],
      exampleDialogue: '',
      systemPrompt: '',
      postHistoryInstructions: '',
      creatorNotes: '',
      tags: [],
      avatarBlobId: null,
      raceId: null,
      initialRuleState: {},
      extensions: {},
      createdAt: NOW,
      updatedAt: NOW,
    };

    let seq = 0;
    const res = await executeMemorySummaryBatch({
      gateway,
      session,
      batch: {
        ownerCharacterId: null,
        items: [
          { floor: 1, message: makeMessage('m1', 'user', '我们查查那本旧账本。') },
          { floor: 2, message: makeMessage('m2', 'assistant', '青铜匣可能在城西典当行。') },
        ],
        startFloor: 1,
        endFloor: 2,
      },
      characters: [charA],
      providers: [provider],
      modelRoutes: routes,
      signal: createAbortController().signal,
      createId: () => `gen_${++seq}`,
      now: () => NOW,
    });

    // 精确命中使用 memory_summary 专用模型而非主聊天模型
    expect(capturedModel).toBe('fast-summary-model');
    expect(res.memoriesToInsert).toHaveLength(2);
    expect(res.memoriesToInsert[0]?.kind).toBe('summary');
    expect(res.memoriesToInsert[0]?.turnRange).toEqual({ startFloor: 1, endFloor: 2 });
    expect(res.memoriesToInsert[0]?.sourceMessageIds).toEqual(['m1', 'm2']);
    expect(res.memoriesToInsert[1]?.kind).toBe('fact');
    expect(res.usageEntry).toMatchObject({
      modelId: 'fast-summary-model',
      category: 'memory',
      inputTokens: 180,
      outputTokens: 90,
    });

    // 已取消信号应立刻抛 LlmAbortedError
    const abortedCtrl = createAbortController();
    abortedCtrl.abort();
    await expect(
      executeMemorySummaryBatch({
        gateway,
        session,
        batch: {
          ownerCharacterId: null,
          items: [{ floor: 1, message: makeMessage('m1', 'user', '测试') }],
          startFloor: 1,
          endFloor: 1,
        },
        characters: [charA],
        providers: [provider],
        modelRoutes: routes,
        signal: abortedCtrl.signal,
        createId: () => 'x',
      }),
    ).rejects.toBeInstanceOf(LlmAbortedError);
  });
});
