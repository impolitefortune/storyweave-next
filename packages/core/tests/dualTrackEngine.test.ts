import { describe, expect, it } from 'vitest';
import {
  createAbortController,
  createBuiltinRpgRulePack,
  createBuiltinUiTemplates,
  extractQuickStatusFromText,
  filterMemoriesForCharacter,
  LlmAbortedError,
  LlmGateway,
  ProviderRouter,
  readSnapshotMeta,
  runDualTrackTurn,
  toSandboxStatusPayload,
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

function makeProvider(): Provider {
  return {
    id: 'prov_mock',
    name: 'Mock OpenAI',
    protocol: 'openai_compatible',
    baseUrl: 'https://mock.local/v1',
    secretRefId: 'sec_mock',
    defaultModel: 'mock-model',
    extraHeaders: {},
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeRoute(slot: ModelRoute['slot'], stream = false): ModelRoute {
  return {
    id: `route_${slot}`,
    slot,
    providerId: 'prov_mock',
    modelId: 'mock-model',
    params: {
      temperature: 0.7,
      topP: 1,
      stream,
      reasoningEffort: 'none',
    },
    updatedAt: NOW,
  };
}

function makeCharacter(id: string, name: string, description: string): Character {
  return {
    id,
    name,
    description,
    personality: '',
    scenario: '幽暗古堡大厅',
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
}

function makeMessage(
  partial: Partial<Message> & { id: string; role: Message['role']; content: string },
): Message {
  return {
    id: partial.id,
    sessionId: partial.sessionId ?? 'sess_1',
    parentId: partial.parentId ?? null,
    activeChildId: partial.activeChildId ?? null,
    role: partial.role,
    speakerCharacterId: partial.speakerCharacterId ?? null,
    swipes: [{ content: partial.content, createdAt: NOW }],
    activeSwipeIndex: 0,
    visibility: partial.visibility ?? { mode: 'public' },
    statusSnapshot: partial.statusSnapshot ?? null,
    debugTraceId: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeOpenAiJsonResponse(content: string): HttpResponse {
  const payload = JSON.stringify({
    id: 'cmpl_mock',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 120, completion_tokens: 40 },
  });
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    text: async () => payload,
  };
}

function createGatewayWithResponder(
  responder: (reqBody: string, opts: HttpRequest) => Promise<HttpResponse> | HttpResponse,
) {
  const capturedBodies: string[] = [];
  const transport: LlmHttpTransport = {
    request: async (opts) => {
      const bodyStr = typeof opts.body === 'string' ? opts.body : '';
      capturedBodies.push(bodyStr);
      return await responder(bodyStr, opts);
    },
    stream: async (opts) => {
      const res = await responder(typeof opts.body === 'string' ? opts.body : '', opts);
      return {
        ...res,
        body: (async function* () {
          yield new TextEncoder().encode(await res.text());
        })(),
      };
    },
  };
  const providers = [makeProvider()];
  const routes = [
    makeRoute('chat_slot_1', false),
    makeRoute('rule_arbiter', false),
    makeRoute('director', false),
    makeRoute('narrator', false),
  ];
  const gateway = new LlmGateway({
    transport,
    router: new ProviderRouter({ providers, routes }),
    resolveSecret: async () => 'sk-mock-secret',
  });
  return { gateway, providers, routes, capturedBodies };
}

describe('Phase 4 双轨引擎、物理级私有记忆隔离与规则状态栏', () => {
  it('DoD #1：群聊中角色 A 的私有事件与私有记忆绝不出现在角色 B 的发包上下文中', async () => {
    const charA = makeCharacter('char_a', '林雾', '冷静的档案管理员');
    const charB = makeCharacter('char_b', '陈屿', '热血的年轻调查员');
    const session: Session = {
      id: 'sess_group',
      title: '古堡三人行',
      mode: 'narrative',
      isGroup: true,
      personaId: null,
      characterIds: [charA.id, charB.id],
      presetId: null,
      rulePackId: null,
      worldbookIds: [],
      uiTemplateId: null,
      activeRouteSlot: 'chat_slot_1',
      narrativeConfig: {
        enableRuleEngine: false,
        enablePrivateMemory: true,
        enableDirector: false,
        enableNarrator: false,
      },
      activeLeafMessageId: 'm2',
      createdAt: NOW,
      updatedAt: NOW,
    };

    const history: Message[] = [
      makeMessage({ id: 'm1', role: 'user', content: '大家在壁炉边汇合。' }),
      makeMessage({
        id: 'm2',
        parentId: 'm1',
        role: 'user',
        content: '我悄悄塞给林雾一张纸条：密室暗码是 SECRET_VAULT_9921。',
        visibility: { mode: 'private', visibleToCharacterIds: [charA.id] },
      }),
    ];

    const memories: Memory[] = [
      {
        id: 'mem_pub',
        sessionId: session.id,
        ownerCharacterId: null,
        kind: 'fact',
        content: '今晚古堡外暴雨倾盆。',
        keywords: [],
        sourceMessageIds: [],
        importance: 5,
        pinned: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'mem_a_priv',
        sessionId: session.id,
        ownerCharacterId: charA.id,
        kind: 'fact',
        content: '林雾暗中知道 KEY_UNDER_FLOORBOARD。',
        keywords: [],
        sourceMessageIds: [],
        importance: 9,
        pinned: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];

    const { gateway, providers, routes, capturedBodies } = createGatewayWithResponder((body) => {
      if (body.includes('你现在仅扮演「林雾」')) {
        return makeOpenAiJsonResponse('林雾不动声色地把纸条收进袖口。');
      }
      return makeOpenAiJsonResponse('陈屿挠了挠头，好奇地看向壁炉。');
    });

    const result = await runDualTrackTurn({
      gateway,
      session,
      characters: [charA, charB],
      historyMessages: history,
      memories,
      userInput: '我们接下来兵分两路还是同行？',
      providers,
      modelRoutes: routes,
      signal: createAbortController().signal,
    });

    expect(result.messagesToAppend).toHaveLength(2);
    expect(result.messagesToAppend.map((m) => m.speakerCharacterId)).toEqual([charA.id, charB.id]);

    // 校验发给底层的真实 HTTP 请求体，物理级验证隔离
    const bodyA = capturedBodies.find((b) => b.includes('你现在仅扮演「林雾」'));
    const bodyB = capturedBodies.find((b) => b.includes('你现在仅扮演「陈屿」'));
    expect(bodyA).toBeDefined();
    expect(bodyB).toBeDefined();

    expect(bodyA).toContain('SECRET_VAULT_9921');
    expect(bodyA).toContain('KEY_UNDER_FLOORBOARD');
    expect(bodyA).toContain('今晚古堡外暴雨倾盆');

    // 绝对不可泄露给角色 B
    expect(bodyB).not.toContain('SECRET_VAULT_9921');
    expect(bodyB).not.toContain('KEY_UNDER_FLOORBOARD');
    expect(bodyB).toContain('今晚古堡外暴雨倾盆');

    // 单独验证私有记忆过滤函数
    expect(filterMemoriesForCharacter(memories, charB.id, true).map((m) => m.id)).toEqual([
      'mem_pub',
    ]);
  });

  it('私密回合仅唤醒可见白名单角色，且回复继承私密可见性', async () => {
    const charA = makeCharacter('char_a', '林雾', '档案员');
    const charB = makeCharacter('char_b', '陈屿', '调查员');
    const session: Session = {
      id: 'sess_priv_turn',
      title: '私聊测试',
      mode: 'quick',
      isGroup: true,
      personaId: null,
      characterIds: [charA.id, charB.id],
      presetId: null,
      rulePackId: null,
      worldbookIds: [],
      uiTemplateId: null,
      activeRouteSlot: 'chat_slot_1',
      narrativeConfig: {
        enableRuleEngine: false,
        enablePrivateMemory: true,
        enableDirector: false,
        enableNarrator: false,
      },
      activeLeafMessageId: null,
      createdAt: NOW,
      updatedAt: NOW,
    };

    const { gateway, providers, routes, capturedBodies } = createGatewayWithResponder(() =>
      makeOpenAiJsonResponse('林雾低声回应：“放心，我不会告诉陈屿。”'),
    );

    const res = await runDualTrackTurn({
      gateway,
      session,
      characters: [charA, charB],
      historyMessages: [],
      userInput: '趁陈屿不在，把怀表交给你保管。',
      userInputVisibility: { mode: 'private', visibleToCharacterIds: [charA.id] },
      providers,
      modelRoutes: routes,
      signal: createAbortController().signal,
    });

    expect(capturedBodies).toHaveLength(1);
    expect(res.messagesToAppend).toHaveLength(1);
    expect(res.messagesToAppend[0]?.speakerCharacterId).toBe(charA.id);
    expect(res.messagesToAppend[0]?.visibility).toEqual({
      mode: 'private',
      visibleToCharacterIds: [charA.id],
    });
  });

  it('DoD #2：跑团模式下确定性规则引擎阻断 AI 篡改衰减属性，并用结构化 ActionIntent 执行硬规则裁决', async () => {
    const rulePack = createBuiltinRpgRulePack(NOW);
    const charA = makeCharacter('char_a', '林雾', '旅者');
    const session: Session = {
      id: 'sess_rpg',
      title: '星尘冒险',
      mode: 'narrative',
      isGroup: false,
      personaId: null,
      characterIds: [charA.id],
      presetId: null,
      rulePackId: rulePack.id,
      worldbookIds: [],
      uiTemplateId: createBuiltinUiTemplates(NOW)[1]!.id,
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

    let callCount = 0;
    const { gateway, providers, routes } = createGatewayWithResponder((body) => {
      callCount += 1;
      if (body.includes('确定性跑团规则的意图提取器')) {
        // AI 输出结构化 ActionIntent，同时恶意尝试把受衰减锁定的 stamina 强行拉满到 100
        return makeOpenAiJsonResponse(
          JSON.stringify({
            actionIntent: { type: 'move', targetLocationId: 'loc_forbidden' },
            proposals: [
              {
                targetKey: 'stamina',
                value: 100,
                reason: 'AI 试图无视衰减恢复满体力',
                aiConfidence: 0.99,
              },
              { targetKey: 'hp', value: 85, reason: '翻越墙垣擦伤', aiConfidence: 0.9 },
            ],
            summary: '强行潜入禁区',
          }),
        );
      }
      return makeOpenAiJsonResponse('沉重的铁门挡住了去路，你只得退回走廊喘息。');
    });

    const result = await runDualTrackTurn({
      gateway,
      session,
      characters: [charA],
      rulePack,
      historyMessages: [],
      userInput: '我尝试绕过守卫进入北翼。',
      actionContext: {
        currentLocationId: 'loc_hall',
        locations: [
          { id: 'loc_hall', name: '大厅', neighborIds: ['loc_forbidden'] },
          {
            id: 'loc_forbidden',
            name: '北翼禁室',
            neighborIds: ['loc_hall'],
            entryBlocked: true,
            entryBlockedReason: '北翼禁室已落锁，严禁擅入',
          },
        ],
      },
      providers,
      modelRoutes: routes,
      signal: createAbortController().signal,
    });

    expect(callCount).toBe(2);
    expect(result.usageEntries.map((u) => u.category)).toEqual(['rule_agent', 'chat']);

    const snap = result.finalStatusSnapshot;
    expect(snap).not.toBeNull();
    const sandbox = toSandboxStatusPayload(snap, 'narrative');
    expect(sandbox.source).toBe('rule_engine');
    expect(sandbox.turn).toBe(1);
    // 1. stamina 初始 90，每回合确定性衰减 -5 => 85；AI 提案改 100 被锁死驳回
    expect(sandbox.values['stamina']).toBe(85);
    // 2. hp 无衰减锁定，接受 AI 合法提案 85
    expect(sandbox.values['hp']).toBe(85);
    // 3. focus 初始 80，每回合恢复 +3 => 83
    expect(sandbox.values['focus']).toBe(83);
    // 4. 派生公式 readiness = clamp(round(85*0.4 + 85*0.35 + 83*0.25), 0, 100) = 85
    expect(sandbox.values['readiness']).toBe(85);
    // 5. 结构化 ActionIntent 触发禁入拦截并传递到沙箱元数据
    expect(sandbox.meta.blockedReason).toBeTruthy();
    expect(sandbox.meta.cycles?.[0]?.phaseName).toBe('晨曦');

    // 确认状态快照中保留了干净的 baseValues 供下一回合续算
    const meta = readSnapshotMeta(snap);
    expect(meta?.baseValues?.['stamina']).toBe(85);
  });

  it('轻聊模式绑定 UI 模板时自动剥离 sw-status 代码块并合并状态快照', async () => {
    const quickTpl = createBuiltinUiTemplates(NOW)[0]!;
    const charA = makeCharacter('char_a', '沈墨', '书店掌柜');
    const session: Session = {
      id: 'sess_quick_hud',
      title: '书店夜话',
      mode: 'quick',
      isGroup: false,
      personaId: null,
      characterIds: [charA.id],
      presetId: null,
      rulePackId: null,
      worldbookIds: [],
      uiTemplateId: quickTpl.id,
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

    const { gateway, providers, routes } = createGatewayWithResponder(() =>
      makeOpenAiJsonResponse(
        '沈墨为你续上一杯热茶，窗外雨声淅沥。\n\n```sw-status\n{"location":"拾光斋柜台","mood":"安静温暖"}\n```',
      ),
    );

    const res = await runDualTrackTurn({
      gateway,
      session,
      characters: [charA],
      uiTemplate: quickTpl,
      historyMessages: [],
      userInput: '今晚雨下得真大。',
      providers,
      modelRoutes: routes,
      signal: createAbortController().signal,
    });

    expect(res.messagesToAppend[0]?.content).toBe('沈墨为你续上一杯热茶，窗外雨声淅沥。');
    const payload = toSandboxStatusPayload(res.messagesToAppend[0]?.statusSnapshot, 'quick');
    expect(payload.source).toBe('quick_extract');
    expect(payload.values['location']).toBe('拾光斋柜台');
    expect(payload.values['mood']).toBe('安静温暖');

    // 验证损坏 JSON 不会污染正文也不会丢弃上一回合状态
    const broken = extractQuickStatusFromText(
      '台灯忽明忽暗。\n```sw-status\n{not-json}\n```',
      res.finalStatusSnapshot,
    );
    expect(broken.cleanText).toBe('台灯忽明忽暗。');
    expect(broken.valid).toBe(false);
    expect(broken.mergedSnapshot).toEqual(res.finalStatusSnapshot);
  });

  it('叙事模式全阶段串联：导演选人 + 多角色并行 + 独立旁白，仅末尾消息挂权威状态栏', async () => {
    const rulePack = createBuiltinRpgRulePack(NOW);
    const c1 = makeCharacter('c1', '林雾', '档案员');
    const c2 = makeCharacter('c2', '陈屿', '调查员');
    const c3 = makeCharacter('c3', '苏晚', '医生');
    const session: Session = {
      id: 'sess_full',
      title: '全阶段推演',
      mode: 'narrative',
      isGroup: true,
      personaId: null,
      characterIds: [c1.id, c2.id, c3.id],
      presetId: null,
      rulePackId: rulePack.id,
      worldbookIds: [],
      uiTemplateId: null,
      activeRouteSlot: 'chat_slot_1',
      narrativeConfig: {
        enableRuleEngine: true,
        enablePrivateMemory: true,
        enableDirector: true,
        enableNarrator: true,
      },
      activeLeafMessageId: null,
      createdAt: NOW,
      updatedAt: NOW,
    };

    const { gateway, providers, routes } = createGatewayWithResponder((body) => {
      if (body.includes('剧场导演')) {
        return makeOpenAiJsonResponse(
          JSON.stringify({ speakerIds: ['c1', 'c3'], stageDirection: '围绕药箱线索交谈' }),
        );
      }
      if (body.includes('独立叙事旁白')) {
        return makeOpenAiJsonResponse('走廊尽头的挂钟敲响十一点，暴雨拍打着彩绘玻璃。');
      }
      if (body.includes('你现在仅扮演「林雾」')) {
        return makeOpenAiJsonResponse('林雾检查着药箱锁扣。');
      }
      return makeOpenAiJsonResponse('苏晚蹲下身辨认瓶身标签。');
    });

    const result = await runDualTrackTurn({
      gateway,
      session,
      characters: [c1, c2, c3],
      rulePack,
      historyMessages: [],
      userInput: '打开角落的旧药箱。',
      skipRuleAgentLlm: true,
      providers,
      modelRoutes: routes,
      signal: createAbortController().signal,
    });

    // 导演只选了 c1 与 c3，加上独立旁白 => 共 3 条消息，c2 未被唤醒
    expect(result.messagesToAppend.map((m) => m.speakerCharacterId)).toEqual(['c1', 'c3', null]);
    expect(result.messagesToAppend[0]?.statusSnapshot).toBeNull();
    expect(result.messagesToAppend[1]?.statusSnapshot).toBeNull();
    expect(result.messagesToAppend[2]?.statusSnapshot).not.toBeNull();
    expect(result.agentLogs.some((l) => l.agent === 'director')).toBe(true);
    expect(result.agentLogs.some((l) => l.agent === 'narrator')).toBe(true);
  });

  it('DoD #3：多角色并发推演中途 Abort 立即中止并抛 LlmAbortedError，不破坏既有状态快照', async () => {
    const rulePack = createBuiltinRpgRulePack(NOW);
    const c1 = makeCharacter('c1', '林雾', '档案员');
    const c2 = makeCharacter('c2', '陈屿', '调查员');
    const session: Session = {
      id: 'sess_abort',
      title: '取消竞态测试',
      mode: 'narrative',
      isGroup: true,
      personaId: null,
      characterIds: [c1.id, c2.id],
      presetId: null,
      rulePackId: rulePack.id,
      worldbookIds: [],
      uiTemplateId: null,
      activeRouteSlot: 'chat_slot_1',
      narrativeConfig: {
        enableRuleEngine: true,
        enablePrivateMemory: true,
        enableDirector: false,
        enableNarrator: true,
      },
      activeLeafMessageId: 'm_prev',
      createdAt: NOW,
      updatedAt: NOW,
    };

    const prevSnapshot: Record<string, unknown> = {
      hp: 100,
      stamina: 85,
      __sw: {
        version: 1,
        mode: 'narrative',
        source: 'rule_engine',
        turn: 1,
        baseValues: { hp: 100, stamina: 85, focus: 83, morale: 75 },
        updatedAt: NOW,
      },
    };
    const history: Message[] = [
      makeMessage({
        id: 'm_prev',
        role: 'assistant',
        speakerCharacterId: c1.id,
        content: '上一回合状态完好。',
        statusSnapshot: prevSnapshot,
      }),
    ];

    const controller = createAbortController();
    const { gateway, providers, routes } = createGatewayWithResponder((_body, opts) => {
      return new Promise<HttpResponse>((_resolve, reject) => {
        if (opts.signal?.aborted) {
          reject(new LlmAbortedError());
          return;
        }
        opts.signal?.addEventListener('abort', () => reject(new LlmAbortedError()));
        setTimeout(() => controller.abort(), 15);
      });
    });

    await expect(
      runDualTrackTurn({
        gateway,
        session,
        characters: [c1, c2],
        rulePack,
        historyMessages: history,
        userInput: '继续探索地下室',
        skipRuleAgentLlm: true,
        providers,
        modelRoutes: routes,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(LlmAbortedError);

    // 确认历史消息及其既有状态快照完全未被就地修改
    expect(readSnapshotMeta(history[0]!.statusSnapshot)?.turn).toBe(1);
    expect(readSnapshotMeta(history[0]!.statusSnapshot)?.baseValues?.['stamina']).toBe(85);
  });
});
