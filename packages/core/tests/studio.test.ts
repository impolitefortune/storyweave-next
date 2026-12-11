import { describe, expect, it } from 'vitest';
import {
  LlmAbortedError,
  LlmGateway,
  ProviderRouter,
  buildStudioMessages,
  createStudioStarterAsset,
  extractJsonObject,
  parseStudioDraft,
  runStudioGeneration,
  serializeStudioAssetForEditor,
  STUDIO_ASSET_KINDS,
  type LlmHttpTransport,
  type ModelRoute,
  type Provider,
} from '../src/index.js';

function createMockProvider(id = 'prov_1'): Provider {
  return {
    id,
    name: 'Mock Studio Provider',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.example.test/v1',
    secretRefId: 'sec_1',
    defaultModel: 'mock-studio-model',
    extraHeaders: {},
    timeoutMs: 15_000,
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('Studio Core Engine (Phase 5.3)', () => {
  it('supports round-trip serialize -> parse for all 4 clean-room starter assets', () => {
    let seq = 0;
    const idFactory = (prefix: string) => `${prefix}_${++seq}`;

    for (const kind of STUDIO_ASSET_KINDS) {
      const starter = createStudioStarterAsset(kind, { now: 1700000000000, idFactory });
      const editorJson = serializeStudioAssetForEditor(starter);
      const parsed = parseStudioDraft(kind, editorJson, { now: 1700000000000, idFactory });

      expect(parsed.ok, `${kind} should parse cleanly`).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.asset.kind).toBe(kind);
      expect(parsed.warnings).toEqual([]);
    }
  });

  it('extracts JSON robustly from markdown fences and prose with escaped braces', () => {
    const fenced = [
      '好的，这是为你生成的角色卡：',
      '```json',
      '{"reply":"包含 } 括号与 \\"引号\\" 的说明","asset":{"name":"雾港行者","firstMessage":"你好。"}}',
      '```',
      '如需调整请告诉我。',
    ].join('\n');

    const extracted = extractJsonObject(fenced);
    expect(extracted).not.toBeNull();
    const parsed = parseStudioDraft('character', fenced);
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.asset.kind === 'character') {
      expect(parsed.asset.character.name).toBe('雾港行者');
      expect(parsed.reply).toContain('括号');
    }

    expect(extractJsonObject('这里完全没有 JSON 数据')).toBeNull();
  });

  it('normalizes rule_pack boundary glitches and catches invalid formula syntax via warnings', () => {
    const raw = JSON.stringify({
      reply: '已创建带瑕疵的规则包',
      asset: {
        name: '测试规则包',
        attributes: [{ key: 'hp', label: '生命', min: 100, max: 0, initial: 150 }],
        formulas: [
          { key: 'bad_formula', expression: 'unknown_fn(hp)' },
          { key: 'good_formula', expression: 'clamp(round(hp * 0.5), 0, 100)' },
        ],
        cycles: [{ name: '昼夜', phases: ['白昼', '黄昏', '夜晚'], durations: [3] }],
        equipments: [
          {
            name: '徽章',
            slot: 'accessory',
            modifiers: [{ attrKey: 'hp', value: 15, unit: 'PERCENT' }],
          },
        ],
      },
    });

    const parsed = parseStudioDraft('rule_pack', raw, { now: 1000 });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.asset.kind !== 'rule_pack') return;

    const attr = parsed.asset.rulePack.attributes[0]!;
    expect(attr.min).toBe(0);
    expect(attr.max).toBe(100);
    expect(attr.initial).toBe(100);
    expect(parsed.asset.rulePack.cycles[0]!.durations).toEqual([3, 1, 1]);
    expect(parsed.warnings.some((w) => w.includes('对调修正'))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes('钳制'))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes('durations 与 phases'))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes('bad_formula') && w.includes('试算失败'))).toBe(
      true,
    );
  });

  it('warns when ui_template includes external URLs or misses onStoryWeaveState hook', () => {
    const raw = JSON.stringify({
      asset: {
        name: '异常模板',
        html: '<img src="https://cdn.example.com/a.png" />',
        css: '',
        js: 'console.log("no listener");',
      },
    });
    const parsed = parseStudioDraft('ui_template', raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.warnings.some((w) => w.includes('外链 URL'))).toBe(true);
    expect(parsed.warnings.some((w) => w.includes('onStoryWeaveState'))).toBe(true);
  });

  it('routes runStudioGeneration to studio slot, tracks usage category=studio, and honors AbortSignal', async () => {
    const provider = createMockProvider('prov_studio');
    const routes: ModelRoute[] = [
      {
        slot: 'chat_slot_1',
        providerId: provider.id,
        modelId: 'chat-model',
        params: { temperature: 0.8, topP: 1, maxTokens: 1024, stream: true },
      },
      {
        slot: 'studio',
        providerId: provider.id,
        modelId: 'studio-dedicated-model',
        params: { temperature: 0.6, topP: 1, maxTokens: 2048, stream: false },
      },
    ];

    let capturedModel = '';
    let mockContent =
      '```json\n{"reply":"已生成世界书","asset":{"name":"星穹档案","entries":[{"title":"总览","keys":["星穹"],"constant":true,"content":"轨道星域"}]}}\n```';
    const transport: LlmHttpTransport = {
      request: async (req) => {
        const parsedBody = JSON.parse(req.body ?? '{}') as { model?: string };
        capturedModel = parsedBody.model ?? '';
        const payload = JSON.stringify({
          choices: [
            {
              message: { content: mockContent },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: 420,
            prompt_tokens_details: { cached_tokens: 210 },
            completion_tokens: 130,
          },
        });
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          text: async () => payload,
        };
      },
      stream: async () => {
        throw new Error('should not stream when studio route stream=false');
      },
    };

    const gateway = new LlmGateway({
      transport,
      router: new ProviderRouter({ providers: [provider], routes }),
      resolveSecret: async () => 'sk-test-secret',
    });

    const controller = new AbortController();
    const res = await runStudioGeneration({
      gateway,
      kind: 'worldbook',
      history: [],
      userInput: '给我一份科幻世界书',
      routes,
      providers: [provider],
      signal: controller.signal,
      allowStream: false,
    });

    expect(capturedModel).toBe('studio-dedicated-model');
    expect(res.parsed.ok).toBe(true);
    expect(res.usageEntry.category).toBe('studio');
    expect(res.usageEntry.inputTokens).toBe(420);
    expect(res.usageEntry.cachedTokens).toBe(210);
    expect(res.usageEntry.outputTokens).toBe(130);

    // 验证未配置 studio 槽位时自动回退 chat_slot_1，且即使输出非 JSON 依然入账 usageEntry
    mockContent = '抱歉，我这次忘记用 JSON 格式了';
    const fallbackRoutes = routes.filter((r) => r.slot !== 'studio');
    const fallbackGateway = new LlmGateway({
      transport,
      router: new ProviderRouter({ providers: [provider], routes: fallbackRoutes }),
      resolveSecret: async () => 'sk-test-secret',
    });
    const fallbackRes = await runStudioGeneration({
      gateway: fallbackGateway,
      kind: 'character',
      history: [],
      userInput: '测试回退与非 JSON 容错',
      routes: fallbackRoutes,
      providers: [provider],
      signal: controller.signal,
      allowStream: false,
    });
    expect(capturedModel).toBe('chat-model');
    expect(fallbackRes.parsed.ok).toBe(false);
    expect(fallbackRes.usageEntry.category).toBe('studio');
    expect(fallbackRes.usageEntry.inputTokens).toBe(420);

    // 验证 buildStudioMessages 保持系统提示在首条并附带当前草案
    const msgs = buildStudioMessages({
      kind: 'worldbook',
      history: [{ id: 'm1', role: 'user', content: '上一轮需求', createdAt: 1 }],
      userInput: '再加两条派系词条',
      currentAssetJson: '{"name":"星穹档案"}',
    });
    expect(msgs[0]!.role).toBe('system');
    expect(msgs[msgs.length - 1]!.content).toContain('星穹档案');

    // 验证 AbortSignal 已取消立即中止
    controller.abort();
    await expect(
      runStudioGeneration({
        gateway,
        kind: 'character',
        history: [],
        userInput: '会被取消的请求',
        routes,
        providers: [provider],
        signal: controller.signal,
      }),
    ).rejects.toThrow(LlmAbortedError);
  });
});
