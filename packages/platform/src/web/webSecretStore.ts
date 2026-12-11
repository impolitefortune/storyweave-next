import type { ISecretStore } from '../contracts.js';

const MASTER_KEY_ID = '__storyweave_master_key__';
const CIPHER_VERSION = 1;

export interface EncryptedSecretEnvelope {
  readonly version: typeof CIPHER_VERSION;
  readonly algorithm: 'AES-GCM';
  readonly iv: number[];
  readonly ciphertext: number[];
}

/** 密钥保险箱底层键值存储抽象（隔离于业务数据库，防明文落业务表） */
export interface SecretKvBackend {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** 内存键值后端（供 Node 测试或临时隐私模式使用） */
export class MemorySecretKvBackend implements SecretKvBackend {
  private readonly store = new Map<string, unknown>();

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.store.get(key) as T | undefined;
  }
  async set(key: string, value: unknown): Promise<void> {
    this.store.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
  async keys(): Promise<string[]> {
    return [...this.store.keys()];
  }
}

/** 独立 IndexedDB 键值后端：结构化存储不可导出 CryptoKey 与密文封套 */
export class IndexedDbSecretKvBackend implements SecretKvBackend {
  private readonly dbName: string;
  private readonly storeName = 'vault';
  private readonly factory: IDBFactory;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = 'storyweave-secret-vault', factory: IDBFactory = globalThis.indexedDB) {
    this.dbName = dbName;
    this.factory = factory;
  }

  private open(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const req = this.factory.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('打开密钥库 IndexedDB 失败'));
      });
    }
    return this.dbPromise;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const db = await this.open();
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error ?? new Error('读取密钥库条目失败'));
    });
  }

  async set(key: string, value: unknown): Promise<void> {
    const db = await this.open();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('写入密钥库条目失败'));
    });
  }

  async delete(key: string): Promise<void> {
    const db = await this.open();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('删除密钥库条目失败'));
    });
  }

  async keys(): Promise<string[]> {
    const db = await this.open();
    return new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).getAllKeys();
      req.onsuccess = () => resolve(req.result.map((k) => String(k)));
      req.onerror = () => reject(req.error ?? new Error('枚举密钥库键名失败'));
    });
  }
}

export interface WebSecretStoreOptions {
  readonly backend?: SecretKvBackend;
  readonly cryptoApi?: Crypto;
}

/**
 * Web 端加密密钥保险箱：
 * 使用 WebCrypto AES-256-GCM + 不可导出主密钥（extractable=false）对 API Key 加密后独立落库，
 * 严禁明文出现在业务表或 localStorage。
 */
export class WebSecretStore implements ISecretStore {
  private readonly backend: SecretKvBackend;
  private readonly cryptoApi: Crypto;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();
  private masterKeyPromise: Promise<CryptoKey> | null = null;

  constructor(options: WebSecretStoreOptions = {}) {
    this.backend =
      options.backend ??
      (typeof globalThis.indexedDB !== 'undefined'
        ? new IndexedDbSecretKvBackend()
        : new MemorySecretKvBackend());
    this.cryptoApi = options.cryptoApi ?? globalThis.crypto;
  }

  private assertValidRefId(secretRefId: string): void {
    const trimmed = secretRefId.trim();
    if (!trimmed || trimmed.startsWith('__')) {
      throw new Error(`非法的密钥引用标识: "${secretRefId}"`);
    }
  }

  private getOrCreateMasterKey(): Promise<CryptoKey> {
    if (!this.masterKeyPromise) {
      this.masterKeyPromise = (async () => {
        const existing = await this.backend.get<CryptoKey>(MASTER_KEY_ID);
        if (existing) return existing;

        // 不可导出主密钥：即使同源脚本也无法调用 exportKey 导出原始密钥字节
        const generated = await this.cryptoApi.subtle.generateKey(
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt'],
        );
        await this.backend.set(MASTER_KEY_ID, generated);
        return generated;
      })();
    }
    return this.masterKeyPromise;
  }

  async setSecret(secretRefId: string, plaintext: string): Promise<void> {
    this.assertValidRefId(secretRefId);
    const key = await this.getOrCreateMasterKey();
    const iv = this.cryptoApi.getRandomValues(new Uint8Array(12));
    const encoded = this.encoder.encode(plaintext);
    const cipherBuf = await this.cryptoApi.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

    const envelope: EncryptedSecretEnvelope = {
      version: CIPHER_VERSION,
      algorithm: 'AES-GCM',
      iv: Array.from(iv),
      ciphertext: Array.from(new Uint8Array(cipherBuf)),
    };
    await this.backend.set(secretRefId, envelope);
  }

  async getSecret(secretRefId: string): Promise<string | undefined> {
    this.assertValidRefId(secretRefId);
    const envelope = await this.backend.get<EncryptedSecretEnvelope>(secretRefId);
    if (!envelope) return undefined;

    const key = await this.getOrCreateMasterKey();
    const iv = new Uint8Array(envelope.iv);
    const ciphertext = new Uint8Array(envelope.ciphertext);
    const plainBuf = await this.cryptoApi.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return this.decoder.decode(plainBuf);
  }

  async deleteSecret(secretRefId: string): Promise<void> {
    this.assertValidRefId(secretRefId);
    await this.backend.delete(secretRefId);
  }

  async hasSecret(secretRefId: string): Promise<boolean> {
    this.assertValidRefId(secretRefId);
    return (await this.backend.get(secretRefId)) !== undefined;
  }

  async listSecretIds(): Promise<string[]> {
    const all = await this.backend.keys();
    return all.filter((k) => k !== MASTER_KEY_ID);
  }
}
