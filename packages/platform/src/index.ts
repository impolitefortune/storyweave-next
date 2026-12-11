import type { IFileStore, IHttpClient, ISecretStore, IStorage } from './contracts.js';
import { FetchHttpClient } from './web/fetchHttpClient.js';
import { IndexedDbStorage } from './web/indexedDbStorage.js';
import { MemoryStorage } from './web/memoryStorage.js';
import { WebFileStore } from './web/webFileStore.js';
import { WebSecretStore } from './web/webSecretStore.js';

export type PlatformKind = 'web' | 'android' | 'ios' | 'desktop';

export interface PlatformCapabilities {
  readonly kind: PlatformKind;
  /** 是否具备绕过浏览器 CORS 的原生 HTTP 能力 */
  readonly nativeHttp: boolean;
  /** 是否具备系统级硬件/钥匙串安全存储 */
  readonly nativeSecretStore: boolean;
  /** 是否使用原生 SQLite 存储 */
  readonly nativeSqlite: boolean;
}

export interface PlatformRuntime {
  readonly capabilities: PlatformCapabilities;
  readonly storage: IStorage;
  readonly secrets: ISecretStore;
  readonly http: IHttpClient;
  readonly files: IFileStore;
}

interface RuntimeGlobals {
  readonly __TAURI_INTERNALS__?: unknown;
  readonly Capacitor?: {
    readonly isNativePlatform?: () => boolean;
    readonly getPlatform?: () => string;
  };
}

/** 探测当前运行宿主平台，为上层选择对应适配器（Web / Capacitor / Tauri） */
export function detectPlatform(env: RuntimeGlobals = globalThis as RuntimeGlobals): PlatformKind {
  if (typeof env.__TAURI_INTERNALS__ !== 'undefined') {
    return 'desktop';
  }
  const cap = env.Capacitor;
  if (cap?.isNativePlatform?.()) {
    const p = cap.getPlatform?.();
    if (p === 'android') return 'android';
    if (p === 'ios') return 'ios';
  }
  return 'web';
}

export function getPlatformCapabilities(
  kind: PlatformKind = detectPlatform(),
): PlatformCapabilities {
  const isNative = kind !== 'web';
  return {
    kind,
    nativeHttp: isNative,
    nativeSecretStore: isNative,
    nativeSqlite: isNative,
  };
}

/** 创建 Web 端默认运行时（有 IndexedDB 时使用原生事务存储，无 IndexedDB 时自动回退内存存储） */
export function createWebPlatformRuntime(): PlatformRuntime {
  const storage: IStorage =
    typeof globalThis.indexedDB !== 'undefined' ? new IndexedDbStorage() : new MemoryStorage();
  return {
    capabilities: getPlatformCapabilities('web'),
    storage,
    secrets: new WebSecretStore(),
    http: new FetchHttpClient(),
    files: new WebFileStore(),
  };
}

export * from './contracts.js';
export * from './db/schema.js';
export * from './db/integrity.js';
export * from './web/index.js';
