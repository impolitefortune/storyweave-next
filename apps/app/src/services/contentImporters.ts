import {
  importCharacterFromJson,
  importCharacterFromPng,
  importPresetBundle,
  importRegexRules,
  importWorldbook,
  type Character,
  type Persona,
  type Preset,
} from '@storyweave/core';
import { createEntityId, type AppRuntime } from './runtime';

export interface CharacterImportSummary {
  readonly character: Character;
  readonly specVersion: string;
  readonly worldbookEntriesCount: number;
  readonly regexRulesCount: number;
}

/** 导入角色卡（自动识别 .png / .json，压缩保存头像并单事务落库内嵌世界书与正则） */
export async function importCharacterFileToStorage(
  runtime: AppRuntime,
  file: File,
): Promise<CharacterImportSummary> {
  const now = Date.now();
  const lowerName = file.name.toLowerCase();
  const isPng = lowerName.endsWith('.png') || file.type === 'image/png';

  let avatarBlobId: string | null = null;
  let parsed;

  if (isPng) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    parsed = importCharacterFromPng(bytes, {
      now,
      idGenerator: () => createEntityId('imp'),
    });
    const blobMeta = await runtime.files.putBlob(
      { data: bytes, mimeType: 'image/png', filename: file.name },
      { maxDimension: 512, maxBytes: 200 * 1024, quality: 0.82 },
    );
    avatarBlobId = blobMeta.id;
  } else {
    const text = await file.text();
    parsed = importCharacterFromJson(text, {
      now,
      idGenerator: () => createEntityId('imp'),
    });
  }

  const charWithAvatar: Character = { ...parsed.character, avatarBlobId };

  await runtime.storage.transaction(
    ['characters', 'worldbooks', 'worldbook_entries', 'regex_rules'],
    'readwrite',
    async (tx) => {
      await tx.put('characters', charWithAvatar);
      if (parsed.embeddedWorldbook) {
        await tx.put('worldbooks', parsed.embeddedWorldbook.worldbook);
        for (const entry of parsed.embeddedWorldbook.entries) {
          await tx.put('worldbook_entries', entry);
        }
      }
      for (const rule of parsed.embeddedRegexRules) {
        await tx.put('regex_rules', rule);
      }
    },
  );

  return {
    character: charWithAvatar,
    specVersion: parsed.specVersion,
    worldbookEntriesCount: parsed.embeddedWorldbook?.entries.length ?? 0,
    regexRulesCount: parsed.embeddedRegexRules.length,
  };
}

/** 导入世界书 JSON（支持原生与 SillyTavern 格式） */
export async function importWorldbookTextToStorage(
  runtime: AppRuntime,
  jsonText: string,
  fallbackName?: string,
): Promise<number> {
  const imported = importWorldbook(jsonText, {
    now: Date.now(),
    fallbackName,
    idGenerator: () => createEntityId('wb'),
  });
  await runtime.storage.transaction(
    ['worldbooks', 'worldbook_entries'],
    'readwrite',
    async (tx) => {
      await tx.put('worldbooks', imported.worldbook);
      for (const entry of imported.entries) {
        await tx.put('worldbook_entries', entry);
      }
    },
  );
  return imported.entries.length;
}

/** 导入模块化预设 JSON */
export async function importPresetTextToStorage(
  runtime: AppRuntime,
  jsonText: string,
): Promise<Preset> {
  const imported = importPresetBundle(jsonText, {
    now: Date.now(),
    idGenerator: () => createEntityId('pre'),
  });
  await runtime.storage.transaction(['presets', 'preset_modules'], 'readwrite', async (tx) => {
    await tx.put('presets', imported.preset);
    for (const mod of imported.modules) {
      await tx.put('preset_modules', mod);
    }
  });
  return imported.preset;
}

/** 导入正则规则 JSON（支持原生与 SillyTavern 格式） */
export async function importRegexTextToStorage(
  runtime: AppRuntime,
  jsonText: string,
): Promise<number> {
  const imported = importRegexRules(jsonText, {
    now: Date.now(),
    idGenerator: () => createEntityId('rx'),
  });
  await runtime.storage.transaction(['regex_rules'], 'readwrite', async (tx) => {
    for (const rule of imported.rules) {
      await tx.put('regex_rules', rule);
    }
  });
  return imported.rules.length;
}

/** 清理未被任何角色或用户人设引用的孤儿头像 Blob */
export async function gcUnusedAvatarBlobs(
  runtime: AppRuntime,
  characters: readonly Character[],
  personas: readonly Persona[],
): Promise<void> {
  const activeIds = new Set<string>();
  for (const c of characters) if (c.avatarBlobId) activeIds.add(c.avatarBlobId);
  for (const p of personas) if (p.avatarBlobId) activeIds.add(p.avatarBlobId);
  await runtime.files.gcOrphans(activeIds);
}

/** 浏览器端通用文件下载辅助 */
export function triggerBrowserDownload(
  filename: string,
  data: string | Uint8Array,
  mime: string,
): void {
  const blobPart = typeof data === 'string' ? data : new Uint8Array(data);
  const blob = new Blob([blobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
