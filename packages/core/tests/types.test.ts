import { describe, expect, it } from 'vitest';
import {
  CharacterSchema,
  CycleDefSchema,
  MessageSchema,
  ProviderSchema,
  RulePackSchema,
  SessionSchema,
  StatusAttrDefSchema,
} from '@storyweave/core';

const NOW = 1_730_000_000_000;

describe('核心 Zod 领域模型与安全边界', () => {
  it('ProviderSchema 严格拒绝明文 apiKey 字段及敏感鉴权 extraHeaders', () => {
    const valid = ProviderSchema.parse({
      id: 'prov-1',
      name: 'DeepSeek 官方',
      protocol: 'openai_compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      secretRefId: 'sec-ds-1',
      defaultModel: 'deepseek-chat',
      extraHeaders: { 'X-Custom-Tag': 'rp' },
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(valid.secretRefId).toBe('sec-ds-1');

    // strict() 拒绝未知明文 apiKey 字段
    expect(() =>
      ProviderSchema.parse({
        ...valid,
        apiKey: 'sk-plaintext-leak',
      }),
    ).toThrow();

    // 禁止通过 extraHeaders 夹带 Authorization / x-api-key
    expect(() =>
      ProviderSchema.parse({
        ...valid,
        extraHeaders: { Authorization: 'Bearer sk-hidden' },
      }),
    ).toThrow(/ISecretStore/);

    expect(() =>
      ProviderSchema.parse({
        ...valid,
        extraHeaders: { 'X-API-Key': 'sk-ant-hidden' },
      }),
    ).toThrow(/ISecretStore/);

    // 拒绝非 http/https 协议
    expect(() =>
      ProviderSchema.parse({
        ...valid,
        baseUrl: 'javascript:alert(1)',
      }),
    ).toThrow();
  });

  it('CycleDefSchema 与 StatusAttrDefSchema 堵死空周期死锁与倒置边界', () => {
    // 根治旧版空 durations 导致永久卡死在阶段 0 的缺陷
    expect(() =>
      CycleDefSchema.parse({
        id: 'cyc-1',
        name: '昼夜循环',
        phases: ['清晨', '夜晚'],
        durations: [],
      }),
    ).toThrow();

    expect(() =>
      CycleDefSchema.parse({
        id: 'cyc-2',
        name: '长度不匹配',
        phases: ['清晨', '夜晚'],
        durations: [4],
      }),
    ).toThrow();

    expect(() =>
      StatusAttrDefSchema.parse({
        key: 'hp',
        label: '生命值',
        min: 100,
        max: 10,
        initial: 50,
      }),
    ).toThrow();

    const pack = RulePackSchema.parse({
      id: 'pack-1',
      name: '基础跑团规则',
      attributes: [{ key: 'hp', label: '生命', min: 0, max: 100, initial: 80 }],
      cycles: [{ id: 'day', name: '昼夜', phases: ['白昼', '黑夜'], durations: [3, 3] }],
      equipments: [
        {
          id: 'eq-1',
          name: '铁甲',
          slot: 'armor',
          modifiers: [{ attrKey: 'hp', value: 15, unit: 'PERCENT' }],
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(pack.conflictOrder).toEqual(['manual', 'hard_rule', 'ai_proposal']);
  });

  it('MessageSchema 校验 activeSwipeIndex 边界与私有记忆可见性', () => {
    const validPrivate = MessageSchema.parse({
      id: 'msg-1',
      sessionId: 'sess-1',
      role: 'assistant',
      speakerCharacterId: 'char-a',
      swipes: [{ content: '悄悄把钥匙藏进袖口。', createdAt: NOW }],
      activeSwipeIndex: 0,
      visibility: { mode: 'private', visibleToCharacterIds: ['char-a'] },
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(validPrivate.visibility.mode).toBe('private');

    // activeSwipeIndex 越界必须拒绝
    expect(() =>
      MessageSchema.parse({
        ...validPrivate,
        activeSwipeIndex: 1,
      }),
    ).toThrow(/activeSwipeIndex/);

    // 私有消息必须至少指定一个可见角色
    expect(() =>
      MessageSchema.parse({
        ...validPrivate,
        visibility: { mode: 'private', visibleToCharacterIds: [] },
      }),
    ).toThrow();
  });

  it('CharacterSchema 与 SessionSchema 默认值完整合法', () => {
    const char = CharacterSchema.parse({
      id: 'char-1',
      name: '艾莉娅',
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(char.alternateGreetings).toEqual([]);
    expect(char.initialRuleState).toEqual({});

    const sess = SessionSchema.parse({
      id: 'sess-1',
      title: '测试冒险',
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(sess.mode).toBe('quick');
    expect(sess.activeRouteSlot).toBe('chat_slot_1');
  });
});
