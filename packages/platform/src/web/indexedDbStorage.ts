import type {
  IStorage,
  IStorageTransaction,
  TableEntityMap,
  TableName,
  TransactionMode,
} from '../contracts.js';
import { parseAndValidateRow, planCascadeDelete, verifyForeignKeys } from '../db/integrity.js';
import { expandRelatedTables, SCHEMA_VERSION, TABLE_INDEXES, TABLE_NAMES } from '../db/schema.js';

export interface IndexedDbStorageOptions {
  readonly dbName?: string;
  /** 允许测试环境注入自定义 IDBFactory */
  readonly idbFactory?: IDBFactory;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 请求失败'));
  });
}

/**
 * Web 端 IndexedDB 原子事务存储：
 * - 自动在 onupgradeneeded 建立全部 16 张规范 ObjectStore 及高频索引；
 * - readwrite 事务自动囊括关联外键表，异常时显式调用 idbTx.abort() 实现原生原子回滚；
 * - 写入校验 Zod Schema 与外键存在性，删除严格执行 CASCADE / SET_NULL 级联。
 */
export class IndexedDbStorage implements IStorage {
  readonly driver = 'indexeddb' as const;
  readonly schemaVersion = SCHEMA_VERSION;

  private readonly dbName: string;
  private readonly factory: IDBFactory | undefined;
  private db: IDBDatabase | null = null;

  constructor(options: IndexedDbStorageOptions = {}) {
    this.dbName = options.dbName ?? 'storyweave-next-db';
    this.factory =
      options.idbFactory ??
      (typeof globalThis.indexedDB !== 'undefined' ? globalThis.indexedDB : undefined);
  }

  async init(): Promise<void> {
    if (this.db) return;
    if (!this.factory) {
      throw new Error('当前运行环境不支持 IndexedDB');
    }

    const factory = this.factory;
    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const openReq = factory.open(this.dbName, SCHEMA_VERSION);
      openReq.onupgradeneeded = () => {
        const database = openReq.result;
        for (const table of TABLE_NAMES) {
          let store: IDBObjectStore;
          if (!database.objectStoreNames.contains(table)) {
            store = database.createObjectStore(table, { keyPath: 'id' });
          } else {
            store = openReq.transaction!.objectStore(table);
          }
          const indexes = TABLE_INDEXES[table] ?? [];
          for (const field of indexes) {
            if (!store.indexNames.contains(field)) {
              store.createIndex(field, field, { unique: false });
            }
          }
        }
      };
      openReq.onsuccess = () => resolve(openReq.result);
      openReq.onerror = () => reject(openReq.error ?? new Error('打开 IndexedDB 失败'));
    });
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  async transaction<R>(
    tables: readonly TableName[],
    mode: TransactionMode,
    fn: (tx: IStorageTransaction) => Promise<R>,
  ): Promise<R> {
    if (!this.db) {
      await this.init();
    }
    const db = this.db!;
    const storeNames = mode === 'readwrite' ? expandRelatedTables(tables) : [...new Set(tables)];
    const idbTx = db.transaction(storeNames, mode);

    let abortedByCaller = false;
    const txDone = new Promise<void>((resolve, reject) => {
      idbTx.oncomplete = () => resolve();
      idbTx.onerror = () => reject(idbTx.error ?? new Error('IndexedDB 事务执行失败'));
      idbTx.onabort = () => {
        if (abortedByCaller) {
          resolve();
        } else {
          reject(idbTx.error ?? new Error('IndexedDB 事务被意外中止'));
        }
      };
    });

    const tx = this.createTx(idbTx, mode);
    let result: R;
    try {
      result = await fn(tx);
    } catch (err) {
      abortedByCaller = true;
      try {
        idbTx.abort();
      } catch {
        // 事务可能已自动中止，忽略二次 abort 异常
      }
      await txDone.catch(() => undefined);
      throw err;
    }

    await txDone;
    return result;
  }

  async pruneTurnTraces(sessionId: string, maxKeep: number): Promise<number> {
    const keep = Math.max(0, Math.floor(maxKeep));
    return this.transaction(['turn_traces'], 'readwrite', async (tx) => {
      const traces = await tx.query('turn_traces', (row) => row.sessionId === sessionId);
      if (traces.length <= keep) return 0;
      traces.sort((a, b) => b.createdAt - a.createdAt);
      const toRemove = traces.slice(keep);
      for (const item of toRemove) {
        await tx.delete('turn_traces', item.id);
      }
      return toRemove.length;
    });
  }

  private createTx(idbTx: IDBTransaction, mode: TransactionMode): IStorageTransaction {
    const assertWritable = (): void => {
      if (mode !== 'readwrite') {
        throw new Error('readonly 事务禁止执行写入或删除操作');
      }
    };

    return {
      async get<T extends TableName>(table: T, id: string): Promise<TableEntityMap[T] | undefined> {
        const res = await requestToPromise(idbTx.objectStore(table).get(id));
        return res as TableEntityMap[T] | undefined;
      },

      async getAll<T extends TableName>(table: T): Promise<TableEntityMap[T][]> {
        const res = await requestToPromise(idbTx.objectStore(table).getAll());
        return res as TableEntityMap[T][];
      },

      async query<T extends TableName>(
        table: T,
        predicate: (row: TableEntityMap[T]) => boolean,
      ): Promise<TableEntityMap[T][]> {
        const all = (await requestToPromise(
          idbTx.objectStore(table).getAll(),
        )) as TableEntityMap[T][];
        return all.filter(predicate);
      },

      async put<T extends TableName>(table: T, value: TableEntityMap[T]): Promise<void> {
        assertWritable();
        const parsed = parseAndValidateRow(table, value);
        await verifyForeignKeys(table, parsed, async (parentTable, id) => {
          const found = await requestToPromise(idbTx.objectStore(parentTable).get(id));
          return found !== undefined;
        });
        await requestToPromise(idbTx.objectStore(table).put(parsed));
      },

      async delete<T extends TableName>(table: T, id: string): Promise<void> {
        assertWritable();
        const existing = await requestToPromise(idbTx.objectStore(table).get(id));
        if (existing === undefined) return;

        const plan = await planCascadeDelete(table, id, async (t) => {
          const rows = await requestToPromise(idbTx.objectStore(t).getAll());
          return rows as Array<Record<string, unknown>>;
        });

        for (const op of plan.deletes) {
          await requestToPromise(idbTx.objectStore(op.table).delete(op.id));
        }
        for (const op of plan.setNulls) {
          const row = (await requestToPromise(idbTx.objectStore(op.table).get(op.id))) as
            Record<string, unknown> | undefined;
          if (row) {
            row[op.field] = null;
            await requestToPromise(idbTx.objectStore(op.table).put(row));
          }
        }
      },

      async clear<T extends TableName>(table: T): Promise<void> {
        assertWritable();
        const all = (await requestToPromise(idbTx.objectStore(table).getAll())) as Array<{
          id: string;
        }>;
        for (const row of all) {
          await this.delete(table, row.id);
        }
      },
    };
  }
}
