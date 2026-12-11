import type { TableEntityMap, TableName } from '../contracts.js';
import { ForeignKeyViolationError, StorageValidationError } from '../contracts.js';
import { FOREIGN_KEY_RULES, TABLE_SCHEMAS } from './schema.js';

/** 使用表对应 Zod Schema 解析并规范化写入行 */
export function parseAndValidateRow<T extends TableName>(
  table: T,
  value: TableEntityMap[T],
): TableEntityMap[T] {
  const schema = TABLE_SCHEMAS[table];
  const result = schema.safeParse(value);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path.length ? `${first.path.join('.')}: ` : '';
    throw new StorageValidationError(
      table,
      `${path}${first?.message ?? result.error.message}`,
      result.error,
    );
  }
  return result.data as TableEntityMap[T];
}

/** 校验当前行所有非空外键指向的父记录存在 */
export async function verifyForeignKeys<T extends TableName>(
  table: T,
  row: TableEntityMap[T],
  exists: (parentTable: TableName, id: string) => Promise<boolean>,
): Promise<void> {
  const record = row as unknown as Record<string, unknown>;
  const rowId = typeof record['id'] === 'string' ? record['id'] : '';

  for (const rule of FOREIGN_KEY_RULES) {
    if (rule.childTable !== table) continue;
    const fkVal = record[rule.field];
    if (typeof fkVal !== 'string' || fkVal.length === 0) continue;
    // 允许自引用指向自己之外的已存在行；若指向自身则无意义直接校验失败
    if (rule.parentTable === table && fkVal === rowId) {
      throw new ForeignKeyViolationError(table, rule.field, rule.parentTable, fkVal);
    }
    const ok = await exists(rule.parentTable, fkVal);
    if (!ok) {
      throw new ForeignKeyViolationError(table, rule.field, rule.parentTable, fkVal);
    }
  }
}

export interface CascadeDeleteOp {
  readonly table: TableName;
  readonly id: string;
}

export interface CascadeSetNullOp {
  readonly table: TableName;
  readonly id: string;
  readonly field: string;
}

export interface CascadePlan {
  readonly deletes: CascadeDeleteOp[];
  readonly setNulls: CascadeSetNullOp[];
}

/**
 * 广度优先规划级联删除与置空集合（带 visited 集合防自引用环路）：
 * 确保删除一个会话/世界书/服务商时，所有关联子行按声明式外键规则一致清理。
 */
export async function planCascadeDelete(
  rootTable: TableName,
  rootId: string,
  getAllRows: (table: TableName) => Promise<Array<Record<string, unknown>>>,
): Promise<CascadePlan> {
  const visitedDelete = new Set<string>([`${rootTable}:${rootId}`]);
  const queue: CascadeDeleteOp[] = [{ table: rootTable, id: rootId }];
  const deletes: CascadeDeleteOp[] = [{ table: rootTable, id: rootId }];
  const rawSetNulls: CascadeSetNullOp[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const rule of FOREIGN_KEY_RULES) {
      if (rule.parentTable !== current.table) continue;
      const children = await getAllRows(rule.childTable);
      for (const child of children) {
        if (child[rule.field] !== current.id) continue;
        const childId = child['id'];
        if (typeof childId !== 'string') continue;

        if (rule.onDelete === 'CASCADE') {
          const key = `${rule.childTable}:${childId}`;
          if (!visitedDelete.has(key)) {
            visitedDelete.add(key);
            const op: CascadeDeleteOp = { table: rule.childTable, id: childId };
            deletes.push(op);
            queue.push(op);
          }
        } else {
          rawSetNulls.push({ table: rule.childTable, id: childId, field: rule.field });
        }
      }
    }
  }

  // 已纳入删除集合的记录无需再做 SET_NULL 更新
  const setNulls = rawSetNulls.filter((op) => !visitedDelete.has(`${op.table}:${op.id}`));
  return { deletes, setNulls };
}
