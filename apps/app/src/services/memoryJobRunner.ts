import {
  createAbortController,
  executeMemorySummaryBatch,
  LlmAbortedError,
  planIncrementalSummaryBatches,
  resolveMemoryConfig,
  type Memory,
} from '@storyweave/core';
import { resolveActivePath } from '../features/chat/messageTree';
import { createAppLlmGateway, createEntityId, type AppRuntime } from './runtime';

export interface MemoryJobStatus {
  readonly state: 'idle' | 'running' | 'error';
  readonly sessionId: string;
  readonly lastAddedCount: number;
  readonly lastCompletedAt: number | null;
  readonly errorMessage: string | null;
}

export interface RunSummaryResult {
  readonly addedMemories: Memory[];
  readonly batchesProcessed: number;
  readonly aborted: boolean;
}

type StatusListener = (sessionId: string, status: MemoryJobStatus) => void;

interface ActiveJobEntry {
  readonly abort: () => void;
  readonly done: Promise<RunSummaryResult>;
  dirty: boolean;
  forceFlushPending: boolean;
}

/**
 * 独立于主聊天 SessionTurnLock 的后台增量记忆补录调度器：
 * - 单会话单飞 + dirty 合并，绝不阻塞主对话发消息；
 * - 摘要生成后在单事务内执行四重校验（未取消 / 会话存在 / 来源楼层均未被删 / 幂等未覆盖），杜绝写脏数据；
 * - 落库同步记录 usage_logs(category: 'memory')。
 */
export class MemoryJobRunner {
  private readonly runtime: AppRuntime;
  private readonly activeJobs = new Map<string, ActiveJobEntry>();
  private readonly statuses = new Map<string, MemoryJobStatus>();
  private readonly listeners = new Set<StatusListener>();
  private readonly onPersisted?: () => void;

  constructor(runtime: AppRuntime, options?: { readonly onPersisted?: () => void }) {
    this.runtime = runtime;
    this.onPersisted = options?.onPersisted;
  }

  getStatus(sessionId: string): MemoryJobStatus {
    return (
      this.statuses.get(sessionId) ?? {
        state: 'idle',
        sessionId,
        lastAddedCount: 0,
        lastCompletedAt: null,
        errorMessage: null,
      }
    );
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateStatus(sessionId: string, patch: Partial<MemoryJobStatus>): void {
    const next: MemoryJobStatus = {
      ...this.getStatus(sessionId),
      ...patch,
      sessionId,
    };
    this.statuses.set(sessionId, next);
    for (const listener of this.listeners) {
      listener(sessionId, next);
    }
  }

  /** 主回合落盘后后台触发：若会话启用自动摘要且待补录旧楼层攒满批次，则并发执行 */
  scheduleSessionSummary(sessionId: string): void {
    void this.runSessionSummary(sessionId, { forceFlushPartial: false, autoOnly: true }).catch(
      () => {
        // 后台异常已在 status 中记录，不抛出未捕获 rejection
      },
    );
  }

  /** 手动立即补录（允许压缩不足一整批的剩余滑出窗口旧楼层） */
  runSessionSummary(
    sessionId: string,
    options?: { readonly forceFlushPartial?: boolean; readonly autoOnly?: boolean },
  ): Promise<RunSummaryResult> {
    const forceFlushPartial = options?.forceFlushPartial ?? false;
    const autoOnly = options?.autoOnly ?? false;

    const existing = this.activeJobs.get(sessionId);
    if (existing) {
      existing.dirty = true;
      if (forceFlushPartial) existing.forceFlushPending = true;
      return existing.done;
    }

    const controller = createAbortController();
    const entry: ActiveJobEntry = {
      abort: () => controller.abort(),
      dirty: false,
      forceFlushPending: false,
      done: Promise.resolve({ addedMemories: [], batchesProcessed: 0, aborted: false }),
    };

    const runPromise = (async (): Promise<RunSummaryResult> => {
      const allAdded: Memory[] = [];
      let totalBatches = 0;
      let force = forceFlushPartial;
      let isAuto = autoOnly;

      try {
        while (true) {
          if (controller.signal.aborted) {
            return { addedMemories: allAdded, batchesProcessed: totalBatches, aborted: true };
          }

          const round = await this.executeOnce(sessionId, controller.signal, force, isAuto);
          allAdded.push(...round.addedMemories);
          totalBatches += round.batchesProcessed;

          if (controller.signal.aborted) {
            return { addedMemories: allAdded, batchesProcessed: totalBatches, aborted: true };
          }
          if (!entry.dirty) break;
          entry.dirty = false;
          force = entry.forceFlushPending;
          entry.forceFlushPending = false;
          isAuto = !force;
        }

        this.updateStatus(sessionId, {
          state: 'idle',
          ...(allAdded.length > 0
            ? { lastAddedCount: allAdded.length, lastCompletedAt: Date.now() }
            : {}),
          errorMessage: null,
        });
        return { addedMemories: allAdded, batchesProcessed: totalBatches, aborted: false };
      } catch (err) {
        if (controller.signal.aborted || err instanceof LlmAbortedError) {
          this.updateStatus(sessionId, { state: 'idle', errorMessage: null });
          return { addedMemories: allAdded, batchesProcessed: totalBatches, aborted: true };
        }
        const msg = err instanceof Error ? err.message : String(err);
        this.updateStatus(sessionId, { state: 'error', errorMessage: msg });
        if (!autoOnly) throw err;
        return { addedMemories: allAdded, batchesProcessed: totalBatches, aborted: false };
      } finally {
        if (this.activeJobs.get(sessionId) === entry) {
          this.activeJobs.delete(sessionId);
        }
      }
    })();

    const mutableEntry = entry as { done: Promise<RunSummaryResult> };
    mutableEntry.done = runPromise;
    this.activeJobs.set(sessionId, entry);
    return runPromise;
  }

  /** 立即取消指定会话正在进行的后台记忆摘要任务（删会话/删子树时必须调用） */
  cancel(sessionId: string): void {
    const existing = this.activeJobs.get(sessionId);
    if (!existing) return;
    existing.dirty = false;
    existing.abort();
    this.updateStatus(sessionId, { state: 'idle', errorMessage: null });
  }

  private async executeOnce(
    sessionId: string,
    signal: import('@storyweave/core').AbortSignalLike,
    forceFlushPartial: boolean,
    autoOnly: boolean,
  ): Promise<{ readonly addedMemories: Memory[]; readonly batchesProcessed: number }> {
    const snapshot = await this.runtime.storage.transaction(
      ['sessions', 'messages', 'memories', 'characters', 'personas', 'providers', 'model_routes'],
      'readonly',
      async (tx) => {
        const session = await tx.get('sessions', sessionId);
        if (!session) return null;
        return {
          session,
          messages: await tx.query('messages', (m) => m.sessionId === sessionId),
          memories: await tx.query('memories', (m) => m.sessionId === sessionId),
          characters: await tx.getAll('characters'),
          personas: await tx.getAll('personas'),
          providers: await tx.getAll('providers'),
          modelRoutes: await tx.getAll('model_routes'),
        };
      },
    );

    if (!snapshot || signal.aborted) {
      return { addedMemories: [], batchesProcessed: 0 };
    }

    const memCfg = resolveMemoryConfig(snapshot.session.memoryConfig);
    if (!memCfg.enabled) return { addedMemories: [], batchesProcessed: 0 };
    if (autoOnly && !memCfg.autoSummarize) return { addedMemories: [], batchesProcessed: 0 };

    const hasProvider = snapshot.providers.some((p) => p.enabled);
    if (!hasProvider) return { addedMemories: [], batchesProcessed: 0 };

    const activePath = resolveActivePath(snapshot.messages, snapshot.session.activeLeafMessageId);
    const plan = planIncrementalSummaryBatches({
      historyMessages: activePath,
      existingMemories: snapshot.memories,
      config: memCfg,
      enablePrivateMemory:
        snapshot.session.isGroup && snapshot.session.narrativeConfig.enablePrivateMemory,
      forceFlushPartial,
      maxBatches: forceFlushPartial ? 4 : 2,
    });

    if (plan.batches.length === 0) {
      return { addedMemories: [], batchesProcessed: 0 };
    }

    this.updateStatus(sessionId, { state: 'running', errorMessage: null });

    const gateway = createAppLlmGateway(this.runtime, () => ({
      providers: snapshot.providers,
      routes: snapshot.modelRoutes,
    }));
    const persona = snapshot.session.personaId
      ? snapshot.personas.find((p) => p.id === snapshot.session.personaId)
      : (snapshot.personas.find((p) => p.isDefault) ?? snapshot.personas[0]);

    const sortedSummaries = snapshot.memories
      .filter((m) => m.kind === 'summary' && m.ownerCharacterId === null)
      .sort((a, b) => b.createdAt - a.createdAt);
    let previousPublicSummary = sortedSummaries[0]?.content;

    const addedMemories: Memory[] = [];
    let batchesProcessed = 0;

    for (const batch of plan.batches) {
      if (signal.aborted) throw new LlmAbortedError();

      const res = await executeMemorySummaryBatch({
        gateway,
        session: snapshot.session,
        batch,
        characters: snapshot.characters,
        ...(persona?.name ? { userName: persona.name } : {}),
        ...(batch.ownerCharacterId === null && previousPublicSummary
          ? { previousSummary: previousPublicSummary }
          : {}),
        providers: snapshot.providers,
        modelRoutes: snapshot.modelRoutes,
        signal,
        createId: () => createEntityId('mem'),
      });

      if (signal.aborted) throw new LlmAbortedError();

      // 四重事务防脏写校验：未取消 + 会话存在 + 全部 sourceMessageIds 仍在 + 幂等未覆盖
      const inserted = await this.runtime.storage.transaction(
        ['sessions', 'messages', 'memories', 'usage_logs'],
        'readwrite',
        async (tx) => {
          if (signal.aborted) return [] as Memory[];
          const latestSession = await tx.get('sessions', sessionId);
          if (!latestSession) return [] as Memory[];

          const sourceIds = batch.items.map((it) => it.message.id);
          for (const msgId of sourceIds) {
            const existingMsg = await tx.get('messages', msgId);
            if (!existingMsg || existingMsg.sessionId !== sessionId) {
              return [] as Memory[];
            }
          }

          const currentMems = await tx.query('memories', (m) => m.sessionId === sessionId);
          const alreadyCovered = new Set<string>();
          for (const m of currentMems) {
            if (m.kind !== 'summary' || m.ownerCharacterId !== batch.ownerCharacterId) continue;
            for (const sid of m.sourceMessageIds) alreadyCovered.add(sid);
          }
          if (sourceIds.every((id) => alreadyCovered.has(id))) {
            return [] as Memory[];
          }

          for (const mem of res.memoriesToInsert) {
            await tx.put('memories', mem);
          }
          await tx.put('usage_logs', {
            id: createEntityId('usage'),
            sessionId,
            providerId: res.usageEntry.providerId,
            modelId: res.usageEntry.modelId,
            category: 'memory',
            inputTokens: res.usageEntry.inputTokens,
            cachedTokens: res.usageEntry.cachedTokens,
            outputTokens: res.usageEntry.outputTokens,
            latencyMs: res.usageEntry.latencyMs,
            createdAt: Date.now(),
          });
          return res.memoriesToInsert;
        },
      );

      if (inserted.length > 0) {
        addedMemories.push(...inserted);
        batchesProcessed += 1;
        if (batch.ownerCharacterId === null) {
          const sum = inserted.find((m) => m.kind === 'summary');
          if (sum) previousPublicSummary = sum.content;
        }
        this.onPersisted?.();
      }
    }

    return { addedMemories, batchesProcessed };
  }
}
