import {
  buildRuleMessageSnapshot,
  createStudioStarterAsset,
  evaluateRuleTurn,
  runStudioGeneration,
  type Character,
  type ModelRoute,
  type Persona,
  type Preset,
  type Provider,
  type RulePack,
  type StudioAssetKind,
  type StudioChatMessage,
  type StudioGenerationResult,
  type StudioMaterializedAsset,
  type UiTemplate,
} from '@storyweave/core';
import { createAppLlmGateway, createEntityId, getAppRuntime, type AppRuntime } from './runtime';
import { buildSingleCharacterSessionRecords } from './sessionFactory';

export interface StudioGenerateTurnInput {
  readonly kind: StudioAssetKind;
  readonly history: readonly StudioChatMessage[];
  readonly userInput: string;
  readonly currentAssetJson?: string | null;
  readonly providers: readonly Provider[];
  readonly routes: readonly ModelRoute[];
  readonly signal: AbortSignal;
  readonly onDelta?: (delta: { readonly text?: string; readonly reasoning?: string }) => void;
  readonly runtime?: AppRuntime;
}

/** 驱动 AI 创作工坊执行一轮对话生成，并将消耗精准写入 usage_logs(category='studio') */
export async function executeStudioGeneration(
  input: StudioGenerateTurnInput,
): Promise<StudioGenerationResult> {
  const runtime = input.runtime ?? getAppRuntime();
  const gateway = createAppLlmGateway(runtime, () => ({
    providers: input.providers,
    routes: input.routes,
  }));

  const result = await runStudioGeneration({
    gateway,
    kind: input.kind,
    history: input.history,
    userInput: input.userInput,
    currentAssetJson: input.currentAssetJson ?? null,
    routes: input.routes,
    providers: input.providers,
    signal: input.signal,
    allowStream: true,
    ...(input.onDelta ? { onDelta: input.onDelta } : {}),
    idOptions: { idFactory: createEntityId },
  });

  await runtime.storage.transaction(['usage_logs'], 'readwrite', async (tx) => {
    await tx.put('usage_logs', {
      id: createEntityId('usage'),
      sessionId: null,
      providerId: result.usageEntry.providerId,
      modelId: result.usageEntry.modelId,
      category: 'studio',
      inputTokens: result.usageEntry.inputTokens,
      cachedTokens: result.usageEntry.cachedTokens,
      outputTokens: result.usageEntry.outputTokens,
      latencyMs: result.usageEntry.latencyMs,
      createdAt: Date.now(),
    });
  });

  return result;
}

export interface StudioImportContext {
  readonly runtime?: AppRuntime;
  readonly characters: readonly Character[];
  readonly personas: readonly Persona[];
  readonly presets: readonly Preset[];
  readonly rulePacks: readonly RulePack[];
  readonly uiTemplates: readonly UiTemplate[];
}

export interface StudioImportResult {
  readonly kind: StudioAssetKind;
  readonly importedId: string;
  readonly importedName: string;
  readonly sessionId: string | null;
}

function extractNumericValues(raw: Readonly<Record<string, unknown>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function createInitialRuleSnapshot(
  rulePack: RulePack,
  char: Character,
  now: number,
): Record<string, unknown> {
  const initEval = evaluateRuleTurn(rulePack, {
    turn: 0,
    raceId: char.raceId,
    currentValues: extractNumericValues(char.initialRuleState),
    decay: { enabled: false },
  });
  return buildRuleMessageSnapshot(initEval, { now });
}

function createFallbackGuideCharacter(now: number): Character {
  const starter = createStudioStarterAsset('character', { now, idFactory: createEntityId });
  if (starter.kind !== 'character') {
    throw new Error('初始化默认角色失败');
  }
  return starter.character;
}

/**
 * 在单一存储事务内原子导入工坊生成物；
 * 当 `openChat = true` 时在同一事务内创建已绑定该生成物的可玩会话与开场白消息，任一失败 100% 原子回滚。
 */
export async function importStudioAssetAtomic(
  asset: StudioMaterializedAsset,
  ctx: StudioImportContext,
  options: { readonly openChat?: boolean } = {},
): Promise<StudioImportResult> {
  const runtime = ctx.runtime ?? getAppRuntime();
  const now = Date.now();
  const openChat = options.openChat === true;

  let importedId = '';
  let importedName = '';
  let sessionId: string | null = null;

  await runtime.storage.transaction(
    [
      'characters',
      'worldbooks',
      'worldbook_entries',
      'rule_packs',
      'ui_templates',
      'sessions',
      'messages',
    ],
    'readwrite',
    async (tx) => {
      const resolvePlayableCharacter = async (): Promise<Character> => {
        const existing = ctx.characters[0];
        if (existing) return existing;
        const created = createFallbackGuideCharacter(now);
        await tx.put('characters', created);
        return created;
      };

      if (asset.kind === 'character') {
        const freshChar: Character = {
          ...asset.character,
          id: createEntityId('char'),
          createdAt: now,
          updatedAt: now,
        };
        await tx.put('characters', freshChar);
        importedId = freshChar.id;
        importedName = freshChar.name;

        if (openChat) {
          const { session, firstMessage } = buildSingleCharacterSessionRecords(freshChar, ctx, {
            customTitle: `${freshChar.name} · 工坊试玩`,
            mode: 'quick',
          });
          await tx.put('sessions', session);
          if (firstMessage) await tx.put('messages', firstMessage);
          sessionId = session.id;
        }
        return;
      }

      if (asset.kind === 'worldbook') {
        const wbId = createEntityId('wb');
        const freshWb = {
          ...asset.worldbook,
          id: wbId,
          createdAt: now,
          updatedAt: now,
        };
        await tx.put('worldbooks', freshWb);
        for (const entry of asset.entries) {
          await tx.put('worldbook_entries', {
            ...entry,
            id: createEntityId('wbe'),
            worldbookId: wbId,
            createdAt: now,
            updatedAt: now,
          });
        }
        importedId = freshWb.id;
        importedName = freshWb.name;

        if (openChat) {
          const char = await resolvePlayableCharacter();
          const { session, firstMessage } = buildSingleCharacterSessionRecords(char, ctx, {
            customTitle: `${freshWb.name} · 世界书试玩`,
            mode: 'quick',
            worldbookIds: [freshWb.id],
          });
          await tx.put('sessions', session);
          if (firstMessage) await tx.put('messages', firstMessage);
          sessionId = session.id;
        }
        return;
      }

      if (asset.kind === 'rule_pack') {
        const freshRulePack: RulePack = {
          ...asset.rulePack,
          id: createEntityId('rp'),
          createdAt: now,
          updatedAt: now,
        };
        await tx.put('rule_packs', freshRulePack);
        importedId = freshRulePack.id;
        importedName = freshRulePack.name;

        if (openChat) {
          const char = await resolvePlayableCharacter();
          const defaultTemplate = ctx.uiTemplates.find((t) => t.enabled) ?? ctx.uiTemplates[0];
          const initialSnapshot = createInitialRuleSnapshot(freshRulePack, char, now);
          const { session, firstMessage } = buildSingleCharacterSessionRecords(char, ctx, {
            customTitle: `${freshRulePack.name} · 跑团试玩`,
            mode: 'narrative',
            rulePackId: freshRulePack.id,
            uiTemplateId: defaultTemplate?.id ?? null,
            narrativeConfig: {
              enableRuleEngine: true,
              enablePrivateMemory: false,
              enableDirector: false,
              enableNarrator: false,
            },
            initialStatusSnapshot: initialSnapshot,
          });
          await tx.put('sessions', session);
          if (firstMessage) await tx.put('messages', firstMessage);
          sessionId = session.id;
        }
        return;
      }

      const freshTemplate: UiTemplate = {
        ...asset.template,
        id: createEntityId('tpl'),
        createdAt: now,
        updatedAt: now,
      };
      await tx.put('ui_templates', freshTemplate);
      importedId = freshTemplate.id;
      importedName = freshTemplate.name;

      if (openChat) {
        const char = await resolvePlayableCharacter();
        const preferNarrative =
          asset.previewPayload.mode === 'narrative' && ctx.rulePacks.length > 0;
        const boundRulePack = preferNarrative ? ctx.rulePacks[0] : undefined;
        const initialSnapshot: Record<string, unknown> = boundRulePack
          ? createInitialRuleSnapshot(boundRulePack, char, now)
          : { ...asset.previewPayload.values };

        const { session, firstMessage } = buildSingleCharacterSessionRecords(char, ctx, {
          customTitle: `${freshTemplate.name} · 状态栏试玩`,
          mode: boundRulePack ? 'narrative' : 'quick',
          rulePackId: boundRulePack?.id ?? null,
          uiTemplateId: freshTemplate.id,
          narrativeConfig: {
            enableRuleEngine: Boolean(boundRulePack),
            enablePrivateMemory: false,
            enableDirector: false,
            enableNarrator: false,
          },
          initialStatusSnapshot: initialSnapshot,
        });
        await tx.put('sessions', session);
        if (firstMessage) await tx.put('messages', firstMessage);
        sessionId = session.id;
      }
    },
  );

  return {
    kind: asset.kind,
    importedId,
    importedName,
    sessionId,
  };
}
