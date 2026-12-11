import type {
  BlobInput,
  IFileStore,
  ImageCompressOptions,
  StoredBlob,
  StoredBlobMeta,
} from '../contracts.js';

export type ImageCompressor = (
  input: { data: Uint8Array; mimeType: string },
  options: Required<ImageCompressOptions>,
) => Promise<{ data: Uint8Array; mimeType: string }>;

export interface BlobKvBackend {
  get(id: string): Promise<StoredBlob | undefined>;
  set(blob: StoredBlob): Promise<void>;
  delete(id: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** 内存 Blob 后端 */
export class MemoryBlobKvBackend implements BlobKvBackend {
  private readonly store = new Map<string, StoredBlob>();

  async get(id: string): Promise<StoredBlob | undefined> {
    const found = this.store.get(id);
    return found ? { ...found, data: new Uint8Array(found.data) } : undefined;
  }
  async set(blob: StoredBlob): Promise<void> {
    this.store.set(blob.id, { ...blob, data: new Uint8Array(blob.data) });
  }
  async delete(id: string): Promise<void> {
    this.store.delete(id);
  }
  async keys(): Promise<string[]> {
    return [...this.store.keys()];
  }
}

/** 独立 IndexedDB Blob 后端（与业务 JSON 表分离，防止大二进制拖慢列表扫描） */
export class IndexedDbBlobKvBackend implements BlobKvBackend {
  private readonly dbName: string;
  private readonly storeName = 'blobs';
  private readonly factory: IDBFactory;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = 'storyweave-blob-store', factory: IDBFactory = globalThis.indexedDB) {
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
            db.createObjectStore(this.storeName, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('打开 Blob IndexedDB 失败'));
      });
    }
    return this.dbPromise;
  }

  async get(id: string): Promise<StoredBlob | undefined> {
    const db = await this.open();
    return new Promise<StoredBlob | undefined>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).get(id);
      req.onsuccess = () => resolve(req.result as StoredBlob | undefined);
      req.onerror = () => reject(req.error ?? new Error('读取 Blob 失败'));
    });
  }

  async set(blob: StoredBlob): Promise<void> {
    const db = await this.open();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put(blob);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('写入 Blob 失败'));
    });
  }

  async delete(id: string): Promise<void> {
    const db = await this.open();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('删除 Blob 失败'));
    });
  }

  async keys(): Promise<string[]> {
    const db = await this.open();
    return new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).getAllKeys();
      req.onsuccess = () => resolve(req.result.map((k) => String(k)));
      req.onerror = () => reject(req.error ?? new Error('枚举 Blob 失败'));
    });
  }
}

const DEFAULT_COMPRESS_OPTIONS: Required<ImageCompressOptions> = {
  maxDimension: 1024,
  maxBytes: 512 * 1024,
  quality: 0.85,
};

/** 浏览器默认图片缩放压缩器（在无 OffscreenCanvas 的 Node 环境安全直通） */
async function defaultBrowserImageCompressor(
  input: { data: Uint8Array; mimeType: string },
  options: Required<ImageCompressOptions>,
): Promise<{ data: Uint8Array; mimeType: string }> {
  if (!input.mimeType.startsWith('image/') || input.mimeType === 'image/svg+xml') {
    return input;
  }
  if (
    typeof globalThis.createImageBitmap !== 'function' ||
    typeof globalThis.OffscreenCanvas !== 'function'
  ) {
    return input;
  }

  const copyBuf = new Uint8Array(input.data).buffer;
  const bitmap = await globalThis.createImageBitmap(new Blob([copyBuf], { type: input.mimeType }));
  try {
    const scale = Math.min(1, options.maxDimension / Math.max(bitmap.width, bitmap.height));
    if (scale >= 1 && input.data.byteLength <= options.maxBytes) {
      return input;
    }

    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new globalThis.OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return input;
    ctx.drawImage(bitmap, 0, 0, width, height);

    const encoded = await canvas.convertToBlob({ type: 'image/webp', quality: options.quality });
    const compressed = new Uint8Array(await encoded.arrayBuffer());
    return compressed.byteLength < input.data.byteLength
      ? { data: compressed, mimeType: encoded.type || 'image/webp' }
      : input;
  } finally {
    bitmap.close();
  }
}

export interface WebFileStoreOptions {
  readonly backend?: BlobKvBackend;
  readonly compressor?: ImageCompressor;
  readonly idGenerator?: () => string;
  readonly now?: () => number;
}

/** Web 端 Blob 文件存储（支持异步图片压缩与孤儿文件 GC） */
export class WebFileStore implements IFileStore {
  private readonly backend: BlobKvBackend;
  private readonly compressor: ImageCompressor;
  private readonly idGenerator: () => string;
  private readonly now: () => number;

  constructor(options: WebFileStoreOptions = {}) {
    this.backend =
      options.backend ??
      (typeof globalThis.indexedDB !== 'undefined'
        ? new IndexedDbBlobKvBackend()
        : new MemoryBlobKvBackend());
    this.compressor = options.compressor ?? defaultBrowserImageCompressor;
    this.idGenerator = options.idGenerator ?? (() => globalThis.crypto.randomUUID());
    this.now = options.now ?? Date.now;
  }

  async putBlob(input: BlobInput, options?: ImageCompressOptions): Promise<StoredBlobMeta> {
    const opts: Required<ImageCompressOptions> = {
      maxDimension: options?.maxDimension ?? DEFAULT_COMPRESS_OPTIONS.maxDimension,
      maxBytes: options?.maxBytes ?? DEFAULT_COMPRESS_OPTIONS.maxBytes,
      quality: options?.quality ?? DEFAULT_COMPRESS_OPTIONS.quality,
    };

    let finalData = input.data;
    let finalMime = input.mimeType;
    if (input.mimeType.startsWith('image/')) {
      const processed = await this.compressor({ data: input.data, mimeType: input.mimeType }, opts);
      finalData = processed.data;
      finalMime = processed.mimeType;
    }

    const id = input.id?.trim() || this.idGenerator();
    const record: StoredBlob = {
      id,
      mimeType: finalMime,
      size: finalData.byteLength,
      createdAt: this.now(),
      ...(input.filename !== undefined ? { filename: input.filename } : {}),
      data: finalData,
    };
    await this.backend.set(record);

    const { data: _ignored, ...meta } = record;
    return meta;
  }

  getBlob(blobId: string): Promise<StoredBlob | undefined> {
    return this.backend.get(blobId);
  }

  deleteBlob(blobId: string): Promise<void> {
    return this.backend.delete(blobId);
  }

  listBlobIds(): Promise<string[]> {
    return this.backend.keys();
  }

  async gcOrphans(referencedBlobIds: ReadonlySet<string>): Promise<string[]> {
    const allIds = await this.backend.keys();
    const removed: string[] = [];
    for (const id of allIds) {
      if (!referencedBlobIds.has(id)) {
        await this.backend.delete(id);
        removed.push(id);
      }
    }
    return removed;
  }
}
