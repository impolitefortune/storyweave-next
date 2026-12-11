import type {
  IStorage,
  IStorageTransaction,
  TableEntityMap,
  TableName,
  TransactionMode,
} from '../contracts.js';
import { parseAndValidateRow, planCascadeDelete, verifyForeignKeys } from '../db/integrity.js';
import { SCHEMA_VERSION, TABLE_NAMES } from '../db/schema.js';

type TableStoreMap = Map<TableName, Map<string, Record<string, unknown>>>;

function createEmptyStores(): TableStoreMap {
  const stores: TableStoreMap = new Map();
  for (const name of TABLE_NAMES) {
    stores.set(name, new Map());
  }
  return stores;
}

function cloneStores(source: TableStoreMap): TableStoreMap {
  const copy: TableStoreMap = new Map();
  for (const [table, rows] of source.entries()) {
    const tableCopy = new Map<string, Record<string, unknown>>();
    for (const [id, row] of rows.entries()) {
      tableCopy.set(id, structuredClone(row));
    }
    copy.set(table, tableCopy);
  }
  return copy;
}

/**
 * 内存事务存储适配器（供 Node 单元测试、无持久化隐私会话与快速回退使用）：
 * 与 IndexedDB/SQLite 共享完全相同的 Zod 校验、外键存在性检查、级联删除与异常原子回滚语义。
 */
export class MemoryStorage implements IStorage {
  readonly driver = 'memory' as const;
  readonly schemaVersion = SCHEMA_VERSION;

  private stores: TableStoreMap = createEmptyStores();
  private writeQueue: Promise<void> = Promise.resolve();
  private initialized = false;

  async init(): Promise<void> {
    this.initialized = true;
  }

  async close(): Promise<void> {
    this.initialized = false;
  }

  async transaction<R>(
    _tables: readonly TableName[],
    mode: TransactionMode,
    fn: (tx: IStorageTransaction) => Promise<R>,
  ): Promise<R> {
    if (!this.initialized) {
      await this.init();
    }

    if (mode === 'readonly') {
      const snapshot = cloneStores(this.stores);
      return fn(this.createTx(snapshot, 'readonly'));
    }

    // 串行化 readwrite 事务，避免并发写入基于旧快照互相覆盖
    let releaseLock!: () => void;
    const prev = this.writeQueue;
    this.writeQueue = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    await prev;

    try {
      const draft = cloneStores(this.stores);
      const tx = this.createTx(draft, 'readwrite');
      const result = await fn(tx);
      // 仅在回调完整成功时原子提交，抛错则丢弃 draft 自动回滚
      this.stores = draft;
      return result;
    } finally {
      releaseLock();
    }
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

  private createTx(working: TableStoreMap, mode: TransactionMode): IStorageTransaction {
    const assertWritable = (): void => {
      if (mode !== 'readwrite') {
        throw new Error('readonly 事务禁止执行写入或删除操作');
      }
    };

    const getTable = (table: TableName): Map<string, Record<string, unknown>> => {
      const map = working.get(table);
      if (!map) throw new Error(`未知存储表: ${table}`);
      return map;
    };

    return {
      async get<T extends TableName>(table: T, id: string): Promise<TableEntityMap[T] | undefined> {
        const row = getTable(table).get(id);
        return row ? (structuredClone(row) as TableEntityMap[T]) : undefined;
      },

      async getAll<T extends TableName>(table: T): Promise<TableEntityMap[T][]> {
        return [...getTable(table).values()].map((r) => structuredClone(r) as TableEntityMap[T]);
      },

      async query<T extends TableName>(
        table: T,
        predicate: (row: TableEntityMap[T]) => boolean,
      ): Promise<TableEntityMap[T][]> {
        const out: TableEntityMap[T][] = [];
        for (const row of getTable(table).values()) {
          const typed = row as TableEntityMap[T];
          if (predicate(typed)) out.push(structuredClone(typed));
        }
        return out;
      },

      async put<T extends TableName>(table: T, value: TableEntityMap[T]): Promise<void> {
        assertWritable();
        const parsed = parseAndValidateRow(table, value);
        await verifyForeignKeys(table, parsed, async (parentTable, id) =>
          getTable(parentTable).has(id),
        );
        const rec = structuredClone(parsed) as unknown as Record<string, unknown>;
        getTable(table).set(String(rec['id']), rec);
      },

      async delete<T extends TableName>(table: T, id: string): Promise<void> {
        assertWritable();
        if (!getTable(table).has(id)) return;
        const plan = await planCascadeDelete(table, id, async (t) => [...getTable(t).values()]);
        for (const op of plan.deletes) {
          getTable(op.table).delete(op.id);
        }
        for (const op of plan.setNulls) {
          const row = getTable(op.table).get(op.id);
          if (row) {
            row[op.field] = null;
          }
        }
      },

      async clear<T extends TableName>(table: T): Promise<void> {
        assertWritable();
        const ids = [...getTable(table).keys()];
        for (const id of ids) {
          await this.delete(table, id);
        }
      },
    };
  }
}
