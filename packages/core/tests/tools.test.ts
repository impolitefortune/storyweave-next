import { describe, expect, it } from 'vitest';
import {
  assembleMessages,
  buildProtocolRequest,
  createAbortController,
  drawFromItems,
  executeWebSearch,
  LlmAbortedError,
  LlmGateway,
  parseNonStreamResponse,
  parseStreamPayload,
  ProviderRouter,
  rollDiceExpression,
  runDualTrackTurn,
  runLlmWithToolLoop,
  searchStoryHistory,
  type Character,
  type HttpRequest,
  type HttpResponse,
  type HttpStreamResponse,
  type LlmHttpTransport,
  type LlmToolDefinition,
  type Message,
  type ModelRoute,
  type Provider,
  type RpToolHandler,
  type Session,
} from '../src/index.js';

const NOW = 1_760_000_000_000;

function makeProvider(protocol: Provider['protocol']): Provider {
  return {
    id: `prov_${protocol}`,
    name: protocol,
    protocol,
    baseUrl: 'https://mock.local/v1',
    secretRefId: null,
    defaultModel: 'mock-fc-model',
    extraHeaders: {},
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeMessage(
  id: string,
  role: 'user' | 'assistant',
  content: string,
  extra?: Partial<Message>,
): Message {
  return {
    id,
    sessionId: 'sess_tool',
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

const SAMPLE_TOOL: LlmToolDefinition = {
  name: 'roll_dice_or_draw',
  description: '掷骰子',
  parameters: {
    type: 'object',
    properties: { expression: { type: 'string' } },
    required: ['expression'],
  },
};

describe('Phase 5.2 四协议 Function Calling 与 RP 工具集全链路测试', () => {
  it('四协议（OpenAI / Anthropic / Gemini / Ollama）工具请求编码与响应解析正确', () => {
    const msgs = [
      { role: 'system' as const, content: '你是跑团主持。' },
      { role: 'user' as const, content: '掷一个 1d20 检定' },
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [
          { id: 'call_1', name: 'roll_dice_or_draw', argumentsJson: '{"expression":"1d20"}' },
        ],
      },
      {
        role: 'tool' as const,
        name: 'roll_dice_or_draw',
        toolCallId: 'call_1',
        content: '{"ok":true,"total":17}',
      },
    ];

    // 1. OpenAI Compatible
    const oaReq = buildProtocolRequest({
      provider: makeProvider('openai_compatible'),
      modelId: 'gpt-mock',
      messages: msgs,
      params: { stream: false },
      stream: false,
      tools: [SAMPLE_TOOL],
      toolChoice: 'auto',
      stripGroups: new Set(),
    });
    expect(oaReq.includedGroups.has('tools')).toBe(true);
    const oaBody = JSON.parse(oaReq.body) as Record<string, unknown>;
    expect(Array.isArray(oaBody['tools'])).toBe(true);
    const oaParsed = parseNonStreamResponse(
      'openai_compatible',
      JSON.stringify({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'c1',
                  type: 'function',
                  function: { name: 'roll_dice_or_draw', arguments: '{"expression":"1d20"}' },
                },
              ],
            },
          },
        ],
      }),
    );
    expect(oaParsed.toolCalls).toEqual([
      { id: 'c1', name: 'roll_dice_or_draw', argumentsJson: '{"expression":"1d20"}' },
    ]);

    // 2. Anthropic（tool_use 与连续 tool_result 必须落入结构化 content[]）
    const anReq = buildProtocolRequest({
      provider: makeProvider('anthropic'),
      modelId: 'claude-mock',
      messages: msgs,
      params: { stream: false },
      stream: false,
      tools: [SAMPLE_TOOL],
      toolChoice: 'required',
      stripGroups: new Set(),
    });
    const anBody = JSON.parse(anReq.body) as {
      messages: Array<{ role: string; content: unknown }>;
      tool_choice: unknown;
    };
    expect(anBody.tool_choice).toEqual({ type: 'any' });
    expect(Array.isArray(anBody.messages[1]?.content)).toBe(true);
    expect(Array.isArray(anBody.messages[2]?.content)).toBe(true);

    const anStreamStart = parseStreamPayload(
      'anthropic',
      'content_block_start',
      JSON.stringify({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'tu_1', name: 'roll_dice_or_draw' },
      }),
    );
    const anStreamDelta = parseStreamPayload(
      'anthropic',
      'content_block_delta',
      JSON.stringify({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '{"expression":"2d6"}' },
      }),
    );
    expect(anStreamStart.toolCallDeltas?.[0]).toMatchObject({
      id: 'tu_1',
      name: 'roll_dice_or_draw',
    });
    expect(anStreamDelta.toolCallDeltas?.[0]).toMatchObject({
      argumentsDelta: '{"expression":"2d6"}',
    });

    // 3. Gemini（functionDeclarations + functionCall + functionResponse 强对象包装）
    const gmReq = buildProtocolRequest({
      provider: makeProvider('gemini'),
      modelId: 'gemini-mock',
      messages: msgs,
      params: { stream: false },
      stream: false,
      tools: [SAMPLE_TOOL],
      toolChoice: { type: 'function', name: 'roll_dice_or_draw' },
      stripGroups: new Set(),
    });
    const gmBody = JSON.parse(gmReq.body) as Record<string, unknown>;
    expect(gmBody['tools']).toBeDefined();
    expect(gmBody['toolConfig']).toEqual({
      functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['roll_dice_or_draw'] },
    });
    const gmParsed = parseNonStreamResponse(
      'gemini',
      JSON.stringify({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [
                { functionCall: { name: 'roll_dice_or_draw', args: { expression: '1d20' } } },
              ],
            },
          },
        ],
      }),
    );
    expect(gmParsed.toolCalls?.[0]?.name).toBe('roll_dice_or_draw');
    expect(gmParsed.toolCalls?.[0]?.argumentsJson).toBe('{"expression":"1d20"}');

    // 4. Ollama（arguments 为对象）
    const olReq = buildProtocolRequest({
      provider: makeProvider('ollama'),
      modelId: 'qwen-mock',
      messages: msgs,
      params: { stream: false },
      stream: false,
      tools: [SAMPLE_TOOL],
      stripGroups: new Set(),
    });
    const olBody = JSON.parse(olReq.body) as {
      messages: Array<{ tool_calls?: Array<{ function: { arguments: unknown } }> }>;
    };
    expect(olBody.messages[2]?.tool_calls?.[0]?.function.arguments).toEqual({ expression: '1d20' });
    const olParsed = parseNonStreamResponse(
      'ollama',
      JSON.stringify({
        done: true,
        message: {
          content: '',
          tool_calls: [
            { function: { name: 'roll_dice_or_draw', arguments: { expression: '3d6' } } },
          ],
        },
      }),
    );
    expect(olParsed.toolCalls?.[0]?.argumentsJson).toBe('{"expression":"3d6"}');
  });

  it('assembleMessages 保留空文本的 assistant toolCalls 且裁剪预算时不留下孤立 tool 消息', () => {
    const assembled = assembleMessages({
      history: [
        { role: 'user', content: 'A'.repeat(200) },
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            { id: 'c1', name: 'roll_dice_or_draw', argumentsJson: '{"expression":"1d20"}' },
          ],
        },
        { role: 'tool', toolCallId: 'c1', name: 'roll_dice_or_draw', content: '{"total":18}' },
        { role: 'assistant', content: '你掷出了 18 点，顺利撬开了锁。' },
      ],
      maxContextTokens: 60,
      normalizeAlternating: true,
    });
    expect(assembled.messages[0]?.role).not.toBe('tool');

    const fullAssembled = assembleMessages({
      history: [
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'c1', name: 'roll_dice_or_draw', argumentsJson: '{}' }],
        },
      ],
    });
    expect(fullAssembled.messages).toHaveLength(1);
    expect(fullAssembled.messages[0]?.toolCalls).toHaveLength(1);
  });

  it('LlmGateway 支持流式分片 tool_calls 聚合，且在 HTTP 400 不支持工具时自动降级剥离 tools', async () => {
    const provider = makeProvider('openai_compatible');
    const routes: ModelRoute[] = [
      {
        id: 'r1',
        slot: 'chat_slot_1',
        providerId: provider.id,
        modelId: 'mock-fc',
        params: { stream: true },
        updatedAt: NOW,
      },
    ];

    // 场景 A：流式分片聚合
    const encoder = new TextEncoder();
    const sseChunks = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_s1","function":{"name":"roll_dice","arguments":"{\\"expr"}}]},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"_or_draw","arguments":"ession\\":\\"2d6\\"}"}}]},"finish_reason":null}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const streamTransport: LlmHttpTransport = {
      async request() {
        throw new Error('unexpected');
      },
      async stream(): Promise<HttpStreamResponse> {
        return {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
          async text() {
            return '';
          },
          body: (async function* () {
            for (const c of sseChunks) yield encoder.encode(c);
          })(),
        };
      },
    };

    const gwStream = new LlmGateway({
      transport: streamTransport,
      router: new ProviderRouter(() => ({ providers: [provider], routes })),
      resolveSecret: async () => undefined,
    });

    const streamRes = await gwStream.stream({
      slot: 'chat_slot_1',
      messages: [{ role: 'user', content: '掷骰' }],
      tools: [SAMPLE_TOOL],
    });
    expect(streamRes.toolCalls).toEqual([
      { id: 'call_s1', name: 'roll_dice_or_draw', argumentsJson: '{"expression":"2d6"}' },
    ]);

    // 场景 B：目标节点不支持 tools 返回 400，网关自动降级剥离 tools 成功返回文本
    const seenBodies: string[] = [];
    const degradeTransport: LlmHttpTransport = {
      async request(req: HttpRequest): Promise<HttpResponse> {
        seenBodies.push(req.body ?? '');
        const parsed = JSON.parse(req.body ?? '{}') as Record<string, unknown>;
        if ('tools' in parsed) {
          return {
            status: 400,
            headers: {},
            async text() {
              return '{"error":"tools not supported by this model"}';
            },
          };
        }
        return {
          status: 200,
          headers: {},
          async text() {
            return JSON.stringify({
              choices: [{ message: { content: '降级纯文本回复成功' }, finish_reason: 'stop' }],
            });
          },
        };
      },
      async stream() {
        throw new Error('unexpected');
      },
    };
    const gwDegrade = new LlmGateway({
      transport: degradeTransport,
      router: new ProviderRouter(() => ({ providers: [provider], routes })),
      resolveSecret: async () => undefined,
    });
    const degRes = await gwDegrade.complete({
      slot: 'chat_slot_1',
      messages: [{ role: 'user', content: '你好' }],
      tools: [SAMPLE_TOOL],
    });
    expect(degRes.text).toBe('降级纯文本回复成功');
    expect(degRes.degradedParams).toContain('tools');
    expect(seenBodies.length).toBeGreaterThanOrEqual(2);
  });

  it('确定性掷骰/抽签工具可按 seed 精确复现并支持 kh/kl 与边界校验', () => {
    const r1 = rollDiceExpression('4d6kh3+2', { seed: 'seed-alpha' });
    const r2 = rollDiceExpression('4d6kh3+2', { seed: 'seed-alpha' });
    expect(r1.total).toBe(r2.total);
    expect(r1.groups[0]?.rolls).toEqual(r2.groups[0]?.rolls);
    expect(r1.groups[0]?.kept).toHaveLength(3);
    expect(r1.groups[0]?.dropped).toHaveLength(1);
    expect(r1.total).toBe((r1.groups[0]?.kept.reduce((a, b) => a + b, 0) ?? 0) + 2);

    const draw1 = drawFromItems(['红桃', '黑桃', '梅花', '方块'], { count: 2, seed: 42 });
    const draw2 = drawFromItems(['红桃', '黑桃', '梅花', '方块'], { count: 2, seed: 42 });
    expect(draw1.picked).toEqual(draw2.picked);
    expect(new Set(draw1.picked).size).toBe(2);

    expect(() => rollDiceExpression('101d6')).toThrow();
    expect(() => rollDiceExpression('bad_expr')).toThrow();
  });

  it('历史原文关键词检索严格执行物理级私有隔离且零命中不凑数', () => {
    const history: Message[] = [
      makeMessage('m1', 'user', '我们在黑曜石矿洞发现了古董罗盘。'),
      makeMessage('m2', 'user', '悄悄告诉林雾：密道暗语是 MOONLIGHT_77。', {
        visibility: { mode: 'private', visibleToCharacterIds: ['char_a'] },
      }),
      makeMessage('m3', 'assistant', '火把在矿洞入口微微摇曳。'),
    ];

    const charBSearchSecret = searchStoryHistory({
      historyMessages: history,
      query: 'MOONLIGHT_77',
      viewerCharacterId: 'char_b',
      enablePrivateMemory: true,
    });
    expect(charBSearchSecret.hits).toEqual([]);
    expect(charBSearchSecret.searchedVisibleFloors).toBe(2);

    const charASearchSecret = searchStoryHistory({
      historyMessages: history,
      query: 'MOONLIGHT_77',
      viewerCharacterId: 'char_a',
      enablePrivateMemory: true,
    });
    expect(charASearchSecret.hits).toHaveLength(1);
    expect(charASearchSecret.hits[0]?.floor).toBe(2);

    const zeroRes = searchStoryHistory({
      historyMessages: history,
      query: '宇宙飞船引擎',
      viewerCharacterId: 'char_a',
      enablePrivateMemory: true,
    });
    expect(zeroRes.hits).toEqual([]);
  });

  it('联网检索适配器支持 Tavily/自定义端点并对报错中的 API Key 全程脱敏', async () => {
    const secretKey = 'tvly-super-secret-999999';
    const transport: LlmHttpTransport = {
      async request(req: HttpRequest): Promise<HttpResponse> {
        if (req.url.includes('fail.example')) {
          return {
            status: 401,
            headers: {},
            async text() {
              return `invalid key ${secretKey}`;
            },
          };
        }
        return {
          status: 200,
          headers: {},
          async text() {
            return JSON.stringify({
              results: [
                {
                  title: '古籍修复工艺',
                  url: 'https://example.org/book',
                  content: '传统线装书修补介绍',
                },
              ],
            });
          },
        };
      },
      async stream() {
        throw new Error('unused');
      },
    };

    const okRes = await executeWebSearch({
      query: '古籍修复',
      config: {
        provider: 'tavily',
        endpoint: '',
        secretRefId: 'web_key',
        customHeaderName: 'Authorization',
        customHeaderBearer: true,
        maxResults: 3,
        timeoutMs: 5000,
      },
      transport,
      resolveSecret: async () => secretKey,
      signal: createAbortController().signal,
    });
    expect(okRes.results).toHaveLength(1);
    expect(okRes.results[0]?.title).toBe('古籍修复工艺');

    await expect(
      executeWebSearch({
        query: '测试报错脱敏',
        config: {
          provider: 'custom',
          endpoint: 'https://fail.example/search',
          secretRefId: 'web_key',
          customHeaderName: 'X-Api-Key',
          customHeaderBearer: false,
          maxResults: 3,
          timeoutMs: 5000,
        },
        transport,
        resolveSecret: async () => secretKey,
        signal: createAbortController().signal,
      }),
    ).rejects.toThrow(/\[REDACTED\]/);
  });

  it('runLlmWithToolLoop 支持超时保护、外层强取消与双轨引擎端到端多轮工具调用', async () => {
    const provider = makeProvider('openai_compatible');
    const routes: ModelRoute[] = [
      {
        id: 'r1',
        slot: 'chat_slot_1',
        providerId: provider.id,
        modelId: 'mock-fc',
        params: { stream: false },
        updatedAt: NOW,
      },
    ];

    // 1. 工具超时保护：慢工具超 80ms 自动标 timeout 并喂回模型正常收束
    let roundIdx = 0;
    const timeoutGateway = new LlmGateway({
      transport: {
        async request(): Promise<HttpResponse> {
          roundIdx += 1;
          if (roundIdx === 1) {
            return {
              status: 200,
              headers: {},
              async text() {
                return JSON.stringify({
                  choices: [
                    {
                      finish_reason: 'tool_calls',
                      message: {
                        content: '',
                        tool_calls: [
                          {
                            id: 'slow_1',
                            type: 'function',
                            function: { name: 'slow_tool', arguments: '{}' },
                          },
                        ],
                      },
                    },
                  ],
                  usage: { prompt_tokens: 50, completion_tokens: 20 },
                });
              },
            };
          }
          return {
            status: 200,
            headers: {},
            async text() {
              return JSON.stringify({
                choices: [
                  { finish_reason: 'stop', message: { content: '工具超时，已改用常规剧情推进。' } },
                ],
                usage: { prompt_tokens: 80, completion_tokens: 30 },
              });
            },
          };
        },
        async stream() {
          throw new Error('unused');
        },
      },
      router: new ProviderRouter(() => ({ providers: [provider], routes })),
      resolveSecret: async () => undefined,
    });

    const slowHandler: RpToolHandler = {
      name: 'slow_tool',
      definition: { name: 'slow_tool', description: '模拟慢工具', parameters: { type: 'object' } },
      async execute(_args, ctx) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 3000);
          ctx.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
          });
        });
        return { ok: true, summary: 'done' };
      },
    };

    const timeoutRes = await runLlmWithToolLoop({
      gateway: timeoutGateway,
      target: { kind: 'slot', slot: 'chat_slot_1', stream: false },
      messages: [{ role: 'user', content: '试试慢工具' }],
      tools: [slowHandler],
      signal: createAbortController().signal,
      toolTimeoutMs: 80,
    });
    expect(timeoutRes.toolTraces[0]?.status).toBe('timeout');
    expect(timeoutRes.finalResult.text).toContain('工具超时');
    expect(timeoutRes.allResults).toHaveLength(2);

    // 2. 外层 AbortSignal 强取消：工具运行中途取消必须立刻抛 LlmAbortedError
    roundIdx = 0;
    const abortCtrl = createAbortController();
    setTimeout(() => abortCtrl.abort(), 40);
    await expect(
      runLlmWithToolLoop({
        gateway: timeoutGateway,
        target: { kind: 'slot', slot: 'chat_slot_1', stream: false },
        messages: [{ role: 'user', content: '取消测试' }],
        tools: [slowHandler],
        signal: abortCtrl.signal,
        toolTimeoutMs: 5000,
      }),
    ).rejects.toBeInstanceOf(LlmAbortedError);

    // 3. 双轨引擎端到端：第 1 轮同时调历史检索 + 确定性掷骰，第 2 轮基于工具结果输出叙事
    let dualRound = 0;
    const dualBodies: string[] = [];
    const dualGateway = new LlmGateway({
      transport: {
        async request(req: HttpRequest): Promise<HttpResponse> {
          dualRound += 1;
          dualBodies.push(req.body ?? '');
          if (dualRound === 1) {
            return {
              status: 200,
              headers: {},
              async text() {
                return JSON.stringify({
                  choices: [
                    {
                      finish_reason: 'tool_calls',
                      message: {
                        content: '',
                        tool_calls: [
                          {
                            id: 'tc_hist',
                            type: 'function',
                            function: {
                              name: 'search_story_history',
                              arguments: '{"query":"翡翠怀表"}',
                            },
                          },
                          {
                            id: 'tc_dice',
                            type: 'function',
                            function: {
                              name: 'roll_dice_or_draw',
                              arguments: '{"mode":"dice","expression":"1d20+3","seed":"fixed-7"}',
                            },
                          },
                        ],
                      },
                    },
                  ],
                  usage: { prompt_tokens: 100, completion_tokens: 40 },
                });
              },
            };
          }
          return {
            status: 200,
            headers: {},
            async text() {
              return JSON.stringify({
                choices: [
                  {
                    finish_reason: 'stop',
                    message: { content: '沈墨翻出早期记录里的翡翠怀表，并按检定结果推开了暗门。' },
                  },
                ],
                usage: { prompt_tokens: 180, completion_tokens: 55 },
              });
            },
          };
        },
        async stream() {
          throw new Error('unused');
        },
      },
      router: new ProviderRouter(() => ({ providers: [provider], routes })),
      resolveSecret: async () => undefined,
    });

    const charA: Character = {
      id: 'char_a',
      name: '沈墨',
      description: '旧书店掌柜',
      personality: '细心',
      scenario: '旧书店',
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
    const session: Session = {
      id: 'sess_tool',
      title: '工具联调测试',
      mode: 'quick',
      isGroup: false,
      personaId: null,
      characterIds: [charA.id],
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
        summaryBatchSize: 4,
        retrievalTopK: 3,
        staticSummaryCount: 2,
        autoSummarize: false,
      },
      toolConfig: {
        enabled: true,
        enableHistorySearch: true,
        enableDiceRoll: true,
        enableWebSearch: false,
        maxRounds: 4,
        toolTimeoutMs: 5000,
      },
      activeLeafMessageId: null,
      createdAt: NOW,
      updatedAt: NOW,
    };

    // 造 6 楼历史：第 1 楼的「翡翠怀表」已经滑出 recentWindowSize=4 窗口，但历史检索工具可精准查回！
    const longHistory: Message[] = [
      makeMessage('h1', 'user', '我们在阁楼箱子里捡到了一枚停摆的翡翠怀表。'),
      makeMessage('h2', 'assistant', '沈墨记下了怀表背面的刻字。'),
      makeMessage('h3', 'user', '之后我们下楼喝茶。'),
      makeMessage('h4', 'assistant', '雨声渐渐变小。'),
      makeMessage('h5', 'user', '窗外路灯亮了。'),
      makeMessage('h6', 'assistant', '店里点起了煤油灯。'),
    ];

    const stages: string[] = [];
    const turnRes = await runDualTrackTurn({
      gateway: dualGateway,
      session,
      characters: [charA],
      historyMessages: longHistory,
      userInput: '查查之前怀表的线索，再掷骰开暗门！',
      providers: [provider],
      modelRoutes: routes,
      signal: createAbortController().signal,
      onStageChange: (s) => stages.push(s),
    });

    expect(stages).toContain('tools');
    expect(turnRes.toolCalls).toHaveLength(2);
    expect(turnRes.toolCalls.map((t) => t.toolName)).toEqual([
      'search_story_history',
      'roll_dice_or_draw',
    ]);
    expect(turnRes.toolCalls.every((t) => t.status === 'ok')).toBe(true);
    expect(turnRes.usageEntries).toHaveLength(2);
    // 第 2 轮发包中必须包含工具回传的第 1 楼「翡翠怀表」摘录
    expect(dualBodies[1]).toContain('翡翠怀表');
    expect(turnRes.messagesToAppend[0]?.content).toContain('推开了暗门');
  });
});
