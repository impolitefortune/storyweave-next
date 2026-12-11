import {
  createBuiltinChineseRpPreset,
  createBuiltinUiTemplates,
  createStudioStarterAsset,
  SessionTurnLock,
  STUDIO_ASSET_KINDS,
  type Persona,
} from '@storyweave/core';
import {
  getPlatformCapabilities,
  MemoryStorage,
  type IFileStore,
  type IHttpClient,
  type ISecretStore,
} from '@storyweave/platform';
import { describe, expect, it } from 'vitest';
import type { AppRuntime } from './runtime';
import { importStudioAssetAtomic } from './studioService';

function createTestRuntime(): AppRuntime {
  const storage = new MemoryStorage();
  const secrets: ISecretStore = {
    setSecret: async () => undefined,
    getSecret: async () => undefined,
    deleteSecret: async () => undefined,
    hasSecret: async () => false,
    listSecretIds: async () => [],
  };
  const files: IFileStore = {
    putBlob: async () => ({
      id: 'blob_1',
      mimeType: 'image/webp',
      size: 1,
      width: 1,
      height: 1,
      createdAt: 1,
    }),
    getBlob: async () => undefined,
    deleteBlob: async () => undefined,
    listBlobIds: async () => [],
    gcOrphans: async () => [],
  };
  const http: IHttpClient = {
    request: async () => {
      throw new Error('unexpected http call');
    },
    stream: async () => {
      throw new Error('unexpected stream call');
    },
  };
  return {
    capabilities: getPlatformCapabilities('web'),
    storage,
    secrets,
    files,
    http,
    turnLock: new SessionTurnLock(),
  };
}

describe('studioService atomic import & play', () => {
  it('atomically imports all 4 studio asset types and creates runnable sessions with valid foreign keys', async () => {
    const runtime = createTestRuntime();
    const now = Date.now();
    const persona: Persona = {
      id: 'persona_test',
      name: '旅行者',
      description: '测试人设',
      avatarBlobId: null,
      perspective: 'second',
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    };
    const { preset, modules } = createBuiltinChineseRpPreset(now);
    const uiTemplates = createBuiltinUiTemplates(now);

    await runtime.storage.transaction(
      ['personas', 'presets', 'preset_modules', 'ui_templates'],
      'readwrite',
      async (tx) => {
        await tx.put('personas', persona);
        await tx.put('presets', preset);
        for (const m of modules) await tx.put('preset_modules', m);
        for (const t of uiTemplates) await tx.put('ui_templates', t);
      },
    );

    const readSnapshot = () =>
      runtime.storage.transaction(
        ['characters', 'rule_packs', 'ui_templates', 'sessions', 'messages', 'worldbook_entries'],
        'readonly',
        async (tx) => ({
          chars: await tx.getAll('characters'),
          rps: await tx.getAll('rule_packs'),
          tpls: await tx.getAll('ui_templates'),
          sessions: await tx.getAll('sessions'),
          messages: await tx.getAll('messages'),
          entries: await tx.getAll('worldbook_entries'),
        }),
      );

    for (const kind of STUDIO_ASSET_KINDS) {
      const starter = createStudioStarterAsset(kind, { now });
      const before = await readSnapshot();

      const imported = await importStudioAssetAtomic(
        starter,
        {
          runtime,
          characters: before.chars,
          personas: [persona],
          presets: [preset],
          rulePacks: before.rps,
          uiTemplates: before.tpls,
        },
        { openChat: true },
      );

      expect(imported.importedId).toBeTruthy();
      expect(imported.sessionId).toBeTruthy();

      const after = await readSnapshot();
      const session = after.sessions.find((s) => s.id === imported.sessionId);
      expect(session).toBeDefined();
      expect(session!.characterIds.length).toBe(1);
      expect(session!.activeLeafMessageId).toBeTruthy();

      if (kind === 'worldbook') {
        expect(session!.worldbookIds).toContain(imported.importedId);
        const entries = after.entries.filter((e) => e.worldbookId === imported.importedId);
        expect(entries.length).toBeGreaterThanOrEqual(1);
      } else if (kind === 'rule_pack') {
        expect(session!.mode).toBe('narrative');
        expect(session!.rulePackId).toBe(imported.importedId);
        const firstMsg = after.messages.find((m) => m.id === session!.activeLeafMessageId);
        expect(firstMsg?.statusSnapshot).toBeTruthy();
      } else if (kind === 'ui_template') {
        expect(session!.uiTemplateId).toBe(imported.importedId);
        const firstMsg = after.messages.find((m) => m.id === session!.activeLeafMessageId);
        expect(firstMsg?.statusSnapshot).toBeTruthy();
      }
    }

    // 重复导入同一个资产不会覆写既有记录，而是生成独立 ID
    const starterChar = createStudioStarterAsset('character', { now });
    const snap1 = await readSnapshot();
    const firstImport = await importStudioAssetAtomic(
      starterChar,
      {
        runtime,
        characters: snap1.chars,
        personas: [persona],
        presets: [preset],
        rulePacks: [],
        uiTemplates,
      },
      { openChat: false },
    );
    const snap2 = await readSnapshot();
    const secondImport = await importStudioAssetAtomic(
      starterChar,
      {
        runtime,
        characters: snap2.chars,
        personas: [persona],
        presets: [preset],
        rulePacks: [],
        uiTemplates,
      },
      { openChat: false },
    );
    expect(firstImport.importedId).not.toBe(secondImport.importedId);
    expect(firstImport.sessionId).toBeNull();
  });
});
