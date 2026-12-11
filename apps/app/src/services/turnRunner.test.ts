import {
  createAbortController,
  createBuiltinRpgRulePack,
  createBuiltinUiTemplates,
  LlmAbortedError,
  readSnapshotMeta,
  SessionTurnLock,
  toSandboxStatusPayload,
  type Character,
  type HttpRequest,
  type HttpResponse,
  type Memory,
  type ModelRoute,
  type Provider,
} from '@storyweave/core';
import { getPlatformCapabilities, MemoryStorage, type PlatformRuntime } from '@storyweave/platform';
import { describe, expect, it } from 'vitest';
import type { AppRuntime } from './runtime';
import { createMultiCharacterGroupSession } from './sessionFactory';
import {
  executeAndPersistDualTrackTurn,
  persistUserMessageTurn,
  type TurnExecutionSnapshot,
} from './turnRunner';

const NOW = 1_760_000_000_000;

function makeJsonRes(content: string): HttpResponse {
  const payload = JSON.stringify({
    id: 'cmpl_1',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 80, completion_tokens: 30 },
  });
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    text: async () => payload,
  };
}

function createTestRuntime(
  responder: (body: string, opts: HttpRequest) => Promise<HttpResponse> | HttpResponse,
): { runtime: AppRuntime; capturedBodies: string[] } {
  const storage = new MemoryStorage();
  const capturedBodies: string[] = [];
  const base: PlatformRuntime = {
    capabilities: getPlatformCapabilities('web'),
    storage,
    http: {
      request: async (opts) => {
        const body = typeof opts.body === 'string' ? opts.body : '';
        capturedBodies.push(body);
        return await responder(body, opts);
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
    },
    secrets: {
      setSecret: async () => {},
      getSecret: async () => 'sk-test-secret',
      deleteSecret: async () => {},
      hasSecret: async () => true,
      listSecretIds: async () => ['sec_test'],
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
    runtime: { ...base, turnLock: new SessionTurnLock() },
    capturedBodies,
  };
}

function makeChar(id: string, name: string): Character {
  return {
    id,
    name,
    description: `${name}的设定`,
    personality: '',
    scenario: '古堡',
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

describe('turnRunner 端到端落库与事务隔离验收（DoD #1/#2/#3）', () => {
  it('群聊私有消息隔离 + 规则确定性结算落库 + 中途取消不破坏上一回合状态快照', async () => {
    let abortOnSecondTurn = false;
    const secondTurnController = createAbortController();

    const { runtime, capturedBodies } = createTestRuntime((body, opts) => {
      if (abortOnSecondTurn) {
        return new Promise<HttpResponse>((_resolve, reject) => {
          opts.signal?.addEventListener('abort', () => reject(new LlmAbortedError()));
          setTimeout(() => secondTurnController.abort(), 10);
        });
      }
      if (body.includes('确定性跑团规则的意图提取器')) {
        return makeJsonRes(
          JSON.stringify({
            actionIntent: { type: 'act', actionTags: ['investigate'] },
            proposals: [
              { targetKey: 'stamina', value: 100, reason: 'AI违规试图满体力', aiConfidence: 0.99 },
              { targetKey: 'morale', value: 82, reason: '发现线索士气大振', aiConfidence: 0.85 },
            ],
          }),
        );
      }
      if (body.includes('你现在仅扮演「林雾」')) {
        return makeJsonRes('林雾微微颔首，将暗格钥匙藏于掌心。');
      }
      return makeJsonRes('陈屿在壁炉边巡视着四周。');
    });

    await runtime.storage.init();
    const charA = makeChar('char_a', '林雾');
    const charB = makeChar('char_b', '陈屿');
    const provider: Provider = {
      id: 'prov_1',
      name: 'Mock',
      protocol: 'openai_compatible',
      baseUrl: 'https://mock.local/v1',
      secretRefId: 'sec_test',
      defaultModel: 'mock-1',
      extraHeaders: {},
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const route: ModelRoute = {
      id: 'route_1',
      slot: 'chat_slot_1',
      providerId: provider.id,
      modelId: 'mock-1',
      params: { temperature: 0.7, topP: 1, stream: false, reasoningEffort: 'none' },
      updatedAt: NOW,
    };
    const rulePack = createBuiltinRpgRulePack(NOW);
    const templates = createBuiltinUiTemplates(NOW);

    await runtime.storage.transaction(
      ['providers', 'model_routes', 'characters', 'rule_packs', 'ui_templates'],
      'readwrite',
      async (tx) => {
        await tx.put('providers', provider);
        await tx.put('model_routes', route);
        await tx.put('characters', charA);
        await tx.put('characters', charB);
        await tx.put('rule_packs', rulePack);
        for (const t of templates) await tx.put('ui_templates', t);
      },
    );

    const session = await createMultiCharacterGroupSession(
      { runtime, characters: [charA, charB], personas: [], presets: [] },
      {
        characterIds: [charA.id, charB.id],
        mode: 'narrative',
        rulePackId: rulePack.id,
        uiTemplateId: templates[1]!.id,
        narrativeConfig: {
          enableRuleEngine: true,
          enablePrivateMemory: true,
          enableDirector: false,
          enableNarrator: false,
        },
      },
    );

    const privateMem: Memory = {
      id: 'mem_a_only',
      sessionId: session.id,
      ownerCharacterId: charA.id,
      kind: 'fact',
      content: '林雾独知暗号_ALPHA_7788',
      keywords: [],
      sourceMessageIds: [],
      importance: 9,
      pinned: true,
      createdAt: NOW,
      updatedAt: NOW,
    };

    const snapshot: TurnExecutionSnapshot = {
      characters: [charA, charB],
      personas: [],
      providers: [provider],
      modelRoutes: [route],
      presetModules: [],
      worldbooks: [],
      worldbookEntries: [],
      regexRules: [],
      uiTemplates: templates,
      rulePacks: [rulePack],
      memories: [privateMem],
    };

    // 先写入一条仅对角色 A 可见的私密事件
    const privTurn = await persistUserMessageTurn({
      runtime,
      session,
      parentId: null,
      rawInput: '悄悄告诉林雾：密道在书架后_SECRET_DOOR_42。',
      visibility: { mode: 'private', visibleToCharacterIds: [charA.id] },
      regexRules: [],
    });

    // 再发起一轮全员公开行动
    const msgsBeforePublic = await runtime.storage.transaction(['messages'], 'readonly', (tx) =>
      tx.query('messages', (m) => m.sessionId === session.id),
    );
    const pubTurn = await persistUserMessageTurn({
      runtime,
      session,
      parentId: privTurn.userMsgId,
      rawInput: '大家集合检查大厅线索！',
      visibility: { mode: 'public' },
      regexRules: [],
    });

    await executeAndPersistDualTrackTurn({
      runtime,
      session,
      historyBeforeUser: msgsBeforePublic,
      userMsgId: pubTurn.userMsgId,
      rawUserInput: '大家集合检查大厅线索！',
      visibility: { mode: 'public' },
      snapshot,
      signal: createAbortController().signal,
    });

    // DoD #1 验证：发往角色 B 的实际 HTTP body 中绝无角色 A 的私有事件和私有记忆
    const charBBody = capturedBodies.find((b) => b.includes('你现在仅扮演「陈屿」'));
    const charABody = capturedBodies.find((b) => b.includes('你现在仅扮演「林雾」'));
    expect(charABody).toContain('SECRET_DOOR_42');
    expect(charABody).toContain('ALPHA_7788');
    expect(charBBody).toBeDefined();
    expect(charBBody).not.toContain('SECRET_DOOR_42');
    expect(charBBody).not.toContain('ALPHA_7788');

    // DoD #2 验证：数据库落盘的末尾消息携带确定性规则状态快照且完整记录 turn_traces & usage_logs
    const afterTurn1 = await runtime.storage.transaction(
      ['messages', 'sessions', 'turn_traces', 'usage_logs'],
      'readonly',
      async (tx) => ({
        messages: await tx.query('messages', (m) => m.sessionId === session.id),
        session: await tx.get('sessions', session.id),
        traces: await tx.query('turn_traces', (t) => t.sessionId === session.id),
        usage: await tx.getAll('usage_logs'),
      }),
    );

    expect(afterTurn1.messages).toHaveLength(4); // priv user + pub user + charA + charB
    const leafMsg = afterTurn1.messages.find(
      (m) => m.id === afterTurn1.session?.activeLeafMessageId,
    );
    expect(leafMsg?.statusSnapshot).not.toBeNull();
    const payload = toSandboxStatusPayload(leafMsg?.statusSnapshot, 'narrative');
    expect(payload.values['stamina']).toBe(85); // 确定性衰减生效，AI 篡改被驳回
    expect(payload.values['morale']).toBe(82); // 合法提案采纳
    expect(afterTurn1.traces[0]?.ruleSettlement).not.toBeNull();
    expect(afterTurn1.usage.some((u) => u.category === 'rule_agent')).toBe(true);

    // DoD #3 验证：第二回合中途取消，数据库消息数与第一回合状态快照 100% 完好无损
    abortOnSecondTurn = true;
    const turn2User = await persistUserMessageTurn({
      runtime,
      session: afterTurn1.session!,
      parentId: leafMsg!.id,
      rawInput: '继续深入地窖',
      visibility: { mode: 'public' },
      regexRules: [],
    });

    await expect(
      executeAndPersistDualTrackTurn({
        runtime,
        session: afterTurn1.session!,
        historyBeforeUser: afterTurn1.messages,
        userMsgId: turn2User.userMsgId,
        rawUserInput: '继续深入地窖',
        visibility: { mode: 'public' },
        snapshot,
        signal: secondTurnController.signal,
      }),
    ).rejects.toBeInstanceOf(LlmAbortedError);

    const afterAbort = await runtime.storage.transaction(['messages'], 'readonly', (tx) =>
      tx.query('messages', (m) => m.sessionId === session.id),
    );
    // 只有新插入的 user 消息，没有任何半成品 assistant 回复写入，且第 1 回合状态快照未受损
    expect(afterAbort).toHaveLength(5);
    const preservedLeaf = afterAbort.find((m) => m.id === leafMsg!.id);
    expect(readSnapshotMeta(preservedLeaf?.statusSnapshot)?.turn).toBe(1);
    expect(readSnapshotMeta(preservedLeaf?.statusSnapshot)?.baseValues?.['stamina']).toBe(85);
  });
});
