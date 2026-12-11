import {
  BUILTIN_ZH_RP_PRESET_ID,
  type Character,
  type EngineMode,
  type NarrativeModulesConfig,
  type Persona,
  type Preset,
  type Session,
} from '@storyweave/core';
import { createEntityId, type AppRuntime } from './runtime';

export interface SessionFactoryContext {
  readonly runtime: AppRuntime;
  readonly characters: readonly Character[];
  readonly personas: readonly Persona[];
  readonly presets: readonly Preset[];
}

export interface CreateGroupSessionInput {
  readonly characterIds: readonly string[];
  readonly title?: string;
  readonly mode?: EngineMode;
  readonly rulePackId?: string | null;
  readonly uiTemplateId?: string | null;
  readonly narrativeConfig?: Partial<NarrativeModulesConfig>;
}

/** 创建单角色会话（兼容自动注入首条开场白与备选开场白 Swipe） */
export async function createSingleCharacterSession(
  ctx: SessionFactoryContext,
  characterId: string,
  customTitle?: string,
): Promise<Session> {
  const char = ctx.characters.find((c) => c.id === characterId);
  if (!char) throw new Error('角色不存在');

  const now = Date.now();
  const defaultPersona = ctx.personas.find((p) => p.isDefault) ?? ctx.personas[0] ?? null;
  const defaultPreset =
    ctx.presets.find((p) => p.id === BUILTIN_ZH_RP_PRESET_ID) ?? ctx.presets[0] ?? null;

  const sessionId = createEntityId('sess');
  const greetings = [char.firstMessage, ...char.alternateGreetings]
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const firstMsgId = greetings.length > 0 ? createEntityId('msg') : null;

  const session: Session = {
    id: sessionId,
    title: customTitle?.trim() || `与 ${char.name} 的对话`,
    mode: 'quick',
    isGroup: false,
    personaId: defaultPersona?.id ?? null,
    characterIds: [char.id],
    presetId: defaultPreset?.id ?? null,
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
    activeLeafMessageId: firstMsgId,
    createdAt: now,
    updatedAt: now,
  };

  await ctx.runtime.storage.transaction(['sessions', 'messages'], 'readwrite', async (tx) => {
    await tx.put('sessions', session);
    if (firstMsgId) {
      await tx.put('messages', {
        id: firstMsgId,
        sessionId,
        parentId: null,
        activeChildId: null,
        role: 'assistant',
        speakerCharacterId: char.id,
        swipes: greetings.map((content) => ({ content, createdAt: now })),
        activeSwipeIndex: 0,
        visibility: { mode: 'public' },
        statusSnapshot: null,
        debugTraceId: null,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  return session;
}

/** 创建多角色编组群聊会话（默认支持视角隔离与规则状态栏绑定） */
export async function createMultiCharacterGroupSession(
  ctx: SessionFactoryContext,
  input: CreateGroupSessionInput,
): Promise<Session> {
  const members = input.characterIds
    .map((id) => ctx.characters.find((c) => c.id === id))
    .filter((c): c is Character => c !== undefined);

  if (members.length < 2) {
    throw new Error('群聊编组至少需要选择 2 名角色。');
  }

  const now = Date.now();
  const defaultPersona = ctx.personas.find((p) => p.isDefault) ?? ctx.personas[0] ?? null;
  const defaultPreset =
    ctx.presets.find((p) => p.id === BUILTIN_ZH_RP_PRESET_ID) ?? ctx.presets[0] ?? null;
  const sessionId = createEntityId('sess');
  const defaultTitle = `群聊：${members.map((m) => m.name).join(' · ')}`;

  const session: Session = {
    id: sessionId,
    title: input.title?.trim() || defaultTitle,
    mode: input.mode ?? 'narrative',
    isGroup: true,
    personaId: defaultPersona?.id ?? null,
    characterIds: members.map((m) => m.id),
    presetId: defaultPreset?.id ?? null,
    rulePackId: input.rulePackId ?? null,
    worldbookIds: [],
    uiTemplateId: input.uiTemplateId ?? null,
    activeRouteSlot: 'chat_slot_1',
    narrativeConfig: {
      enableRuleEngine: input.narrativeConfig?.enableRuleEngine ?? Boolean(input.rulePackId),
      enablePrivateMemory: input.narrativeConfig?.enablePrivateMemory ?? true,
      enableDirector: input.narrativeConfig?.enableDirector ?? false,
      enableNarrator: input.narrativeConfig?.enableNarrator ?? false,
    },
    activeLeafMessageId: null,
    createdAt: now,
    updatedAt: now,
  };

  await ctx.runtime.storage.transaction(['sessions'], 'readwrite', async (tx) => {
    await tx.put('sessions', session);
  });

  return session;
}
