import type {
  Character,
  LlmHttpTransport,
  Memory,
  Message,
  ModelRoute,
  Persona,
  Preset,
  PresetModule,
  Provider,
  RegexRule,
  RulePack,
  Session,
  TurnTrace,
  UiTemplate,
  UsageLog,
  Worldbook,
  WorldbookEntry,
} from '@storyweave/core';

/** 规范化存储层的全部 16 张强约束逻辑表（对应方案第 4.3.A 节） */
export interface TableEntityMap {
  personas: Persona;
  providers: Provider;
  model_routes: ModelRoute;
  characters: Character;
  worldbooks: Worldbook;
  worldbook_entries: WorldbookEntry;
  presets: Preset;
  preset_modules: PresetModule;
  regex_rules: RegexRule;
  ui_templates: UiTemplate;
  rule_packs: RulePack;
  sessions: Session;
  messages: Message;
  memories: Memory;
  turn_traces: TurnTrace;
  usage_logs: UsageLog;
}

export type TableName = keyof TableEntityMap;
export type StorageDriver = 'indexeddb' | 'sqlite' | 'memory';
export type TransactionMode = 'readonly' | 'readwrite';

export class StorageValidationError extends Error {
  readonly table: TableName;
  constructor(table: TableName, message: string, cause?: unknown) {
    super(`表 "${table}" 数据校验失败: ${message}`);
    this.name = 'StorageValidationError';
    this.table = table;
    if (cause !== undefined) this.cause = cause;
  }
}

export class ForeignKeyViolationError extends Error {
  readonly childTable: TableName;
  readonly field: string;
  readonly parentTable: TableName;
  readonly missingId: string;

  constructor(childTable: TableName, field: string, parentTable: TableName, missingId: string) {
    super(`外键约束冲突: ${childTable}.${field} 引用的 ${parentTable}(${missingId}) 不存在`);
    this.name = 'ForeignKeyViolationError';
    this.childTable = childTable;
    this.field = field;
    this.parentTable = parentTable;
    this.missingId = missingId;
  }
}

/** 事务内数据访问接口：所有写入必须经过 Zod 校验与外键完整性检查 */
export interface IStorageTransaction {
  get<T extends TableName>(table: T, id: string): Promise<TableEntityMap[T] | undefined>;
  getAll<T extends TableName>(table: T): Promise<TableEntityMap[T][]>;
  query<T extends TableName>(
    table: T,
    predicate: (row: TableEntityMap[T]) => boolean,
  ): Promise<TableEntityMap[T][]>;
  put<T extends TableName>(table: T, value: TableEntityMap[T]): Promise<void>;
  delete<T extends TableName>(table: T, id: string): Promise<void>;
  clear<T extends TableName>(table: T): Promise<void>;
}

/** 跨端统一持久化存储契约（Web IndexedDB / 原生 SQLite / 内存测试驱动） */
export interface IStorage {
  readonly driver: StorageDriver;
  readonly schemaVersion: number;
  init(): Promise<void>;
  close(): Promise<void>;
  /**
   * 原子事务封装：
   * 回调抛出任何异常时必须完整回滚，严禁吞错后提交半成品数据。
   */
  transaction<R>(
    tables: readonly TableName[],
    mode: TransactionMode,
    fn: (tx: IStorageTransaction) => Promise<R>,
  ): Promise<R>;
  /** 按条数上限清理单会话历史 TurnTrace，防止调试日志撑爆主库 */
  pruneTurnTraces(sessionId: string, maxKeep: number): Promise<number>;
}

/**
 * 跨端安全密钥库契约：
 * Web -> WebCrypto AES-GCM 保险箱；Android/iOS -> Keystore/Keychain；Desktop -> OS Keyring。
 */
export interface ISecretStore {
  setSecret(secretRefId: string, plaintext: string): Promise<void>;
  getSecret(secretRefId: string): Promise<string | undefined>;
  deleteSecret(secretRefId: string): Promise<void>;
  hasSecret(secretRefId: string): Promise<boolean>;
  listSecretIds(): Promise<string[]>;
}

/** 跨端 HTTP 传输契约，直接复用 @storyweave/core 的 LlmHttpTransport 接口 */
export type IHttpClient = LlmHttpTransport;

export interface BlobInput {
  readonly id?: string;
  readonly data: Uint8Array;
  readonly mimeType: string;
  readonly filename?: string;
}

export interface ImageCompressOptions {
  readonly maxDimension?: number;
  readonly maxBytes?: number;
  readonly quality?: number;
}

export interface StoredBlobMeta {
  readonly id: string;
  readonly mimeType: string;
  readonly size: number;
  readonly createdAt: number;
  readonly filename?: string;
}

export interface StoredBlob extends StoredBlobMeta {
  readonly data: Uint8Array;
}

/** 图片与二进制附件存储契约（支持异步压缩与孤儿文件 GC） */
export interface IFileStore {
  putBlob(input: BlobInput, options?: ImageCompressOptions): Promise<StoredBlobMeta>;
  getBlob(blobId: string): Promise<StoredBlob | undefined>;
  deleteBlob(blobId: string): Promise<void>;
  listBlobIds(): Promise<string[]>;
  /** 根据当前业务实体仍引用的 blobId 集合，清理所有孤儿文件并返回已删除列表 */
  gcOrphans(referencedBlobIds: ReadonlySet<string>): Promise<string[]>;
}
