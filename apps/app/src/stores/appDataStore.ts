import {
  reorderPresetModules,
  togglePresetModule,
  type Character,
  type ModelRoute,
  type ModelRouteSlot,
  type Persona,
  type Preset,
  type PresetModule,
  type Provider,
  type RegexRule,
  type Session,
  type UsageLog,
  type Worldbook,
  type WorldbookEntry,
} from '@storyweave/core';
import { create } from 'zustand';
import {
  gcUnusedAvatarBlobs,
  importCharacterFileToStorage,
  importPresetTextToStorage,
  importRegexTextToStorage,
  importWorldbookTextToStorage,
  type CharacterImportSummary,
} from '../services/contentImporters';
import {
  createAppLlmGateway,
  createDemoCharacter,
  ensureBuiltinPreset,
  getAppRuntime,
} from '../services/runtime';
import {
  createMultiCharacterGroupSession,
  createSingleCharacterSession,
  type CreateGroupSessionInput,
} from '../services/sessionFactory';

export type { CharacterImportSummary, CreateGroupSessionInput };

export interface ConnectionTestResult {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly detail: string;
}

interface AppDataState {
  hydrated: boolean;
  loading: boolean;
  personas: Persona[];
  providers: Provider[];
  providerSecretPresent: Record<string, boolean>;
  modelRoutes: ModelRoute[];
  characters: Character[];
  worldbooks: Worldbook[];
  worldbookEntries: WorldbookEntry[];
  presets: Preset[];
  presetModules: PresetModule[];
  regexRules: RegexRule[];
  sessions: Session[];
  usageLogs: UsageLog[];

  hydrate: () => Promise<void>;
  savePersona: (persona: Persona) => Promise<void>;
  deletePersona: (personaId: string) => Promise<void>;
  saveProvider: (provider: Provider, plaintextApiKey?: string) => Promise<void>;
  deleteProvider: (providerId: string) => Promise<void>;
  testProviderConnection: (
    provider: Provider,
    overrideApiKey?: string,
  ) => Promise<ConnectionTestResult>;
  saveModelRoute: (route: ModelRoute) => Promise<void>;
  deleteModelRouteSlot: (slot: ModelRouteSlot) => Promise<void>;
  ensureDefaultChatSlot: (provider: Provider, slot?: ModelRouteSlot) => Promise<void>;
  saveCharacter: (character: Character) => Promise<void>;
  deleteCharacter: (characterId: string) => Promise<void>;
  importCharacterFile: (file: File) => Promise<CharacterImportSummary>;
  createDemoCharacterAndSession: () => Promise<Session>;
  saveWorldbook: (wb: Worldbook) => Promise<void>;
  deleteWorldbook: (wbId: string) => Promise<void>;
  saveWorldbookEntry: (entry: WorldbookEntry) => Promise<void>;
  deleteWorldbookEntry: (entryId: string) => Promise<void>;
  importWorldbookText: (jsonText: string, fallbackName?: string) => Promise<number>;
  togglePresetModuleEnabled: (moduleId: string, enabled: boolean) => Promise<void>;
  reorderPresetModuleList: (presetId: string, orderedIds: readonly string[]) => Promise<void>;
  savePresetModule: (mod: PresetModule) => Promise<void>;
  importPresetText: (jsonText: string) => Promise<Preset>;
  saveRegexRule: (rule: RegexRule) => Promise<void>;
  deleteRegexRule: (ruleId: string) => Promise<void>;
  importRegexText: (jsonText: string) => Promise<number>;
  createSessionForCharacter: (characterId: string, customTitle?: string) => Promise<Session>;
  createGroupSession: (input: CreateGroupSessionInput) => Promise<Session>;
  updateSession: (session: Session) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  clearUsageLogs: () => Promise<void>;
}

export const useAppDataStore = create<AppDataState>((set, get) => ({
  hydrated: false,
  loading: false,
  personas: [],
  providers: [],
  providerSecretPresent: {},
  modelRoutes: [],
  characters: [],
  worldbooks: [],
  worldbookEntries: [],
  presets: [],
  presetModules: [],
  regexRules: [],
  sessions: [],
  usageLogs: [],

  hydrate: async () => {
    set({ loading: true });
    const runtime = getAppRuntime();
    await ensureBuiltinPreset(runtime);

    const snapshot = await runtime.storage.transaction(
      [
        'personas',
        'providers',
        'model_routes',
        'characters',
        'worldbooks',
        'worldbook_entries',
        'presets',
        'preset_modules',
        'regex_rules',
        'sessions',
        'usage_logs',
      ],
      'readonly',
      async (tx) => ({
        personas: await tx.getAll('personas'),
        providers: await tx.getAll('providers'),
        modelRoutes: await tx.getAll('model_routes'),
        characters: await tx.getAll('characters'),
        worldbooks: await tx.getAll('worldbooks'),
        worldbookEntries: await tx.getAll('worldbook_entries'),
        presets: await tx.getAll('presets'),
        presetModules: await tx.getAll('preset_modules'),
        regexRules: await tx.getAll('regex_rules'),
        sessions: await tx.getAll('sessions'),
        usageLogs: await tx.getAll('usage_logs'),
      }),
    );

    const secretMap: Record<string, boolean> = {};
    for (const p of snapshot.providers) {
      secretMap[p.id] = p.secretRefId ? await runtime.secrets.hasSecret(p.secretRefId) : false;
    }

    snapshot.sessions.sort((a, b) => b.updatedAt - a.updatedAt);
    snapshot.usageLogs.sort((a, b) => b.createdAt - a.createdAt);
    set({ ...snapshot, providerSecretPresent: secretMap, hydrated: true, loading: false });
  },

  savePersona: async (persona) => {
    const runtime = getAppRuntime();
    await runtime.storage.transaction(['personas'], 'readwrite', async (tx) => {
      if (persona.isDefault) {
        for (const item of await tx.getAll('personas')) {
          if (item.id !== persona.id && item.isDefault) {
            await tx.put('personas', { ...item, isDefault: false, updatedAt: Date.now() });
          }
        }
      }
      await tx.put('personas', persona);
    });
    await get().hydrate();
  },

  deletePersona: async (personaId) => {
    await getAppRuntime().storage.transaction(['personas'], 'readwrite', (tx) =>
      tx.delete('personas', personaId),
    );
    await get().hydrate();
  },

  saveProvider: async (provider, plaintextApiKey) => {
    const runtime = getAppRuntime();
    let finalProvider = provider;
    const trimmedKey = plaintextApiKey?.trim();
    if (trimmedKey) {
      const refId = provider.secretRefId ?? `secret_${provider.id}`;
      await runtime.secrets.setSecret(refId, trimmedKey);
      finalProvider = { ...provider, secretRefId: refId };
    }
    await runtime.storage.transaction(['providers'], 'readwrite', (tx) =>
      tx.put('providers', finalProvider),
    );
    await get().hydrate();
  },

  deleteProvider: async (providerId) => {
    const runtime = getAppRuntime();
    const target = get().providers.find((p) => p.id === providerId);
    await runtime.storage.transaction(['providers'], 'readwrite', (tx) =>
      tx.delete('providers', providerId),
    );
    if (target?.secretRefId) await runtime.secrets.deleteSecret(target.secretRefId);
    await get().hydrate();
  },

  testProviderConnection: async (provider, overrideApiKey) => {
    const runtime = getAppRuntime();
    const t0 = performance.now();
    const trimmed = overrideApiKey?.trim();
    const gw = createAppLlmGateway(
      trimmed
        ? { ...runtime, secrets: { ...runtime.secrets, getSecret: async () => trimmed } }
        : runtime,
      () => ({ providers: [provider], routes: [] }),
    );
    try {
      const res = await gw.complete({
        provider: {
          ...provider,
          secretRefId: trimmed
            ? (provider.secretRefId ?? `tmp_${provider.id}`)
            : provider.secretRefId,
        },
        modelId: provider.defaultModel,
        messages: [{ role: 'user', content: '请仅回复 OK' }],
        params: { maxTokens: 16, temperature: 0, stream: false },
      });
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - t0),
        detail: `连通成功，回复：${res.text.slice(0, 60) || '(空)'}`,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  },

  saveModelRoute: async (route) => {
    await getAppRuntime().storage.transaction(['model_routes'], 'readwrite', async (tx) => {
      for (const old of await tx.query('model_routes', (r) => r.slot === route.slot)) {
        if (old.id !== route.id) await tx.delete('model_routes', old.id);
      }
      await tx.put('model_routes', route);
    });
    await get().hydrate();
  },

  deleteModelRouteSlot: async (slot) => {
    await getAppRuntime().storage.transaction(['model_routes'], 'readwrite', async (tx) => {
      for (const old of await tx.query('model_routes', (r) => r.slot === slot)) {
        await tx.delete('model_routes', old.id);
      }
    });
    await get().hydrate();
  },

  ensureDefaultChatSlot: async (provider, slot = 'chat_slot_1') => {
    await get().saveModelRoute({
      id: `route_${slot}`,
      slot,
      providerId: provider.id,
      modelId: provider.defaultModel,
      params: { temperature: 0.85, stream: true },
      updatedAt: Date.now(),
    });
  },

  saveCharacter: async (character) => {
    await getAppRuntime().storage.transaction(['characters'], 'readwrite', (tx) =>
      tx.put('characters', character),
    );
    await get().hydrate();
  },

  deleteCharacter: async (characterId) => {
    const runtime = getAppRuntime();
    await runtime.storage.transaction(['characters'], 'readwrite', (tx) =>
      tx.delete('characters', characterId),
    );
    await get().hydrate();
    await gcUnusedAvatarBlobs(runtime, get().characters, get().personas);
  },

  importCharacterFile: async (file) => {
    const summary = await importCharacterFileToStorage(getAppRuntime(), file);
    await get().hydrate();
    return summary;
  },

  createDemoCharacterAndSession: async () => {
    const demo = createDemoCharacter();
    await get().saveCharacter(demo);
    return get().createSessionForCharacter(demo.id);
  },

  saveWorldbook: async (wb) => {
    await getAppRuntime().storage.transaction(['worldbooks'], 'readwrite', (tx) =>
      tx.put('worldbooks', wb),
    );
    await get().hydrate();
  },

  deleteWorldbook: async (wbId) => {
    await getAppRuntime().storage.transaction(['worldbooks'], 'readwrite', (tx) =>
      tx.delete('worldbooks', wbId),
    );
    await get().hydrate();
  },

  saveWorldbookEntry: async (entry) => {
    await getAppRuntime().storage.transaction(['worldbook_entries'], 'readwrite', (tx) =>
      tx.put('worldbook_entries', entry),
    );
    await get().hydrate();
  },

  deleteWorldbookEntry: async (entryId) => {
    await getAppRuntime().storage.transaction(['worldbook_entries'], 'readwrite', (tx) =>
      tx.delete('worldbook_entries', entryId),
    );
    await get().hydrate();
  },

  importWorldbookText: async (jsonText, fallbackName) => {
    const count = await importWorldbookTextToStorage(getAppRuntime(), jsonText, fallbackName);
    await get().hydrate();
    return count;
  },

  togglePresetModuleEnabled: async (moduleId, enabled) => {
    const target = togglePresetModule(get().presetModules, moduleId, enabled).find(
      (m) => m.id === moduleId,
    );
    if (!target) return;
    await getAppRuntime().storage.transaction(['preset_modules'], 'readwrite', (tx) =>
      tx.put('preset_modules', target),
    );
    await get().hydrate();
  },

  reorderPresetModuleList: async (presetId, orderedIds) => {
    const reordered = reorderPresetModules(
      get().presetModules.filter((m) => m.presetId === presetId),
      orderedIds,
    );
    await getAppRuntime().storage.transaction(['preset_modules'], 'readwrite', async (tx) => {
      for (const mod of reordered) await tx.put('preset_modules', mod);
    });
    await get().hydrate();
  },

  savePresetModule: async (mod) => {
    await getAppRuntime().storage.transaction(['preset_modules'], 'readwrite', (tx) =>
      tx.put('preset_modules', mod),
    );
    await get().hydrate();
  },

  importPresetText: async (jsonText) => {
    const preset = await importPresetTextToStorage(getAppRuntime(), jsonText);
    await get().hydrate();
    return preset;
  },

  saveRegexRule: async (rule) => {
    await getAppRuntime().storage.transaction(['regex_rules'], 'readwrite', (tx) =>
      tx.put('regex_rules', rule),
    );
    await get().hydrate();
  },

  deleteRegexRule: async (ruleId) => {
    await getAppRuntime().storage.transaction(['regex_rules'], 'readwrite', (tx) =>
      tx.delete('regex_rules', ruleId),
    );
    await get().hydrate();
  },

  importRegexText: async (jsonText) => {
    const count = await importRegexTextToStorage(getAppRuntime(), jsonText);
    await get().hydrate();
    return count;
  },

  createSessionForCharacter: async (characterId, customTitle) => {
    const { characters, personas, presets } = get();
    const session = await createSingleCharacterSession(
      { runtime: getAppRuntime(), characters, personas, presets },
      characterId,
      customTitle,
    );
    await get().hydrate();
    return session;
  },

  createGroupSession: async (input) => {
    const { characters, personas, presets } = get();
    const session = await createMultiCharacterGroupSession(
      { runtime: getAppRuntime(), characters, personas, presets },
      input,
    );
    await get().hydrate();
    return session;
  },

  updateSession: async (session) => {
    await getAppRuntime().storage.transaction(['sessions'], 'readwrite', (tx) =>
      tx.put('sessions', session),
    );
    await get().hydrate();
  },

  deleteSession: async (sessionId) => {
    const runtime = getAppRuntime();
    runtime.memoryRunner?.cancel(sessionId);
    await runtime.storage.transaction(['sessions'], 'readwrite', (tx) =>
      tx.delete('sessions', sessionId),
    );
    await get().hydrate();
  },

  clearUsageLogs: async () => {
    await getAppRuntime().storage.transaction(['usage_logs'], 'readwrite', (tx) =>
      tx.clear('usage_logs'),
    );
    await get().hydrate();
  },
}));
