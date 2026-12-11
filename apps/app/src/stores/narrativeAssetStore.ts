import {
  BUILTIN_RPG_RULE_PACK_ID,
  createBuiltinRpgRulePack,
  createBuiltinUiTemplates,
  type Memory,
  type RulePack,
  type UiTemplate,
} from '@storyweave/core';
import { create } from 'zustand';
import { getAppRuntime } from '../services/runtime';

interface NarrativeAssetState {
  assetsHydrated: boolean;
  uiTemplates: UiTemplate[];
  rulePacks: RulePack[];
  memories: Memory[];

  hydrateAssets: () => Promise<void>;
  saveUiTemplate: (template: UiTemplate) => Promise<void>;
  deleteUiTemplate: (id: string) => Promise<void>;
  resetBuiltinUiTemplates: () => Promise<void>;
  saveRulePack: (pack: RulePack) => Promise<void>;
  deleteRulePack: (id: string) => Promise<void>;
  resetBuiltinRulePack: () => Promise<void>;
  saveMemory: (memory: Memory) => Promise<void>;
  deleteMemory: (id: string) => Promise<void>;
}

/** 幂等初始化 100% 原创内置动态 UI 状态栏模板与标准冒险者规则包 */
async function ensureBuiltinNarrativeAssets(): Promise<void> {
  const runtime = getAppRuntime();
  await runtime.storage.init();

  const builtins = createBuiltinUiTemplates(Date.now());
  const defaultPack = createBuiltinRpgRulePack(Date.now());

  const { existingTplIds, hasDefaultPack } = await runtime.storage.transaction(
    ['ui_templates', 'rule_packs'],
    'readonly',
    async (tx) => {
      const tpls = await tx.getAll('ui_templates');
      const pack = await tx.get('rule_packs', BUILTIN_RPG_RULE_PACK_ID);
      return {
        existingTplIds: new Set(tpls.map((t) => t.id)),
        hasDefaultPack: Boolean(pack),
      };
    },
  );

  const missingTpls = builtins.filter((t) => !existingTplIds.has(t.id));
  if (missingTpls.length === 0 && hasDefaultPack) return;

  await runtime.storage.transaction(['ui_templates', 'rule_packs'], 'readwrite', async (tx) => {
    for (const tpl of missingTpls) {
      await tx.put('ui_templates', tpl);
    }
    if (!hasDefaultPack) {
      await tx.put('rule_packs', defaultPack);
    }
  });
}

export const useNarrativeAssetStore = create<NarrativeAssetState>((set, get) => ({
  assetsHydrated: false,
  uiTemplates: [],
  rulePacks: [],
  memories: [],

  hydrateAssets: async () => {
    const runtime = getAppRuntime();
    await ensureBuiltinNarrativeAssets();
    const data = await runtime.storage.transaction(
      ['ui_templates', 'rule_packs', 'memories'],
      'readonly',
      async (tx) => ({
        uiTemplates: await tx.getAll('ui_templates'),
        rulePacks: await tx.getAll('rule_packs'),
        memories: await tx.getAll('memories'),
      }),
    );

    data.uiTemplates.sort((a, b) => a.createdAt - b.createdAt);
    data.rulePacks.sort((a, b) => a.createdAt - b.createdAt);
    data.memories.sort((a, b) => b.createdAt - a.createdAt);

    set({
      assetsHydrated: true,
      uiTemplates: data.uiTemplates,
      rulePacks: data.rulePacks,
      memories: data.memories,
    });
  },

  saveUiTemplate: async (template) => {
    await getAppRuntime().storage.transaction(['ui_templates'], 'readwrite', (tx) =>
      tx.put('ui_templates', template),
    );
    await get().hydrateAssets();
  },

  deleteUiTemplate: async (id) => {
    await getAppRuntime().storage.transaction(['ui_templates'], 'readwrite', (tx) =>
      tx.delete('ui_templates', id),
    );
    await get().hydrateAssets();
  },

  resetBuiltinUiTemplates: async () => {
    const builtins = createBuiltinUiTemplates(Date.now());
    await getAppRuntime().storage.transaction(['ui_templates'], 'readwrite', async (tx) => {
      for (const tpl of builtins) {
        await tx.put('ui_templates', tpl);
      }
    });
    await get().hydrateAssets();
  },

  saveRulePack: async (pack) => {
    await getAppRuntime().storage.transaction(['rule_packs'], 'readwrite', (tx) =>
      tx.put('rule_packs', pack),
    );
    await get().hydrateAssets();
  },

  deleteRulePack: async (id) => {
    await getAppRuntime().storage.transaction(['rule_packs'], 'readwrite', (tx) =>
      tx.delete('rule_packs', id),
    );
    await get().hydrateAssets();
  },

  resetBuiltinRulePack: async () => {
    const defaultPack = createBuiltinRpgRulePack(Date.now());
    await getAppRuntime().storage.transaction(['rule_packs'], 'readwrite', (tx) =>
      tx.put('rule_packs', defaultPack),
    );
    await get().hydrateAssets();
  },

  saveMemory: async (memory) => {
    await getAppRuntime().storage.transaction(['memories'], 'readwrite', (tx) =>
      tx.put('memories', memory),
    );
    await get().hydrateAssets();
  },

  deleteMemory: async (id) => {
    await getAppRuntime().storage.transaction(['memories'], 'readwrite', (tx) =>
      tx.delete('memories', id),
    );
    await get().hydrateAssets();
  },
}));
