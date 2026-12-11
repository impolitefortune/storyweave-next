import type { UsageCategory, UsageLog } from '../types/index.js';

export const ANALYTICS_CATEGORIES: readonly UsageCategory[] = [
  'chat',
  'memory',
  'rule_agent',
  'studio',
];

export const USAGE_CATEGORY_LABELS: Record<UsageCategory, string> = {
  chat: '主对话',
  memory: '记忆总结',
  rule_agent: '规则 Agent',
  studio: '创作工坊',
};

export const NO_SESSION_FILTER_VALUE = '__none__';

export type AnalyticsTimeRange = 'all' | 'today' | '7d' | '30d';

export interface UsageAnalyticsFilter {
  readonly timeRange?: AnalyticsTimeRange;
  readonly category?: UsageCategory | 'all';
  readonly modelId?: string | 'all';
  readonly providerId?: string | 'all';
  readonly sessionId?: string | 'all';
  readonly now?: number;
}

export interface UsageAnalyticsLookup {
  readonly sessionTitles?: Readonly<Record<string, string>>;
  readonly providerNames?: Readonly<Record<string, string>>;
}

export interface UsageTotals {
  readonly count: number;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly uncachedInputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cacheHitRate: number;
  readonly avgLatencyMs: number;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
}

export interface CategoryUsageStat {
  readonly category: UsageCategory;
  readonly count: number;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly uncachedInputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cacheHitRate: number;
  readonly avgLatencyMs: number;
  readonly tokenShare: number;
}

export interface ModelUsageStat {
  readonly key: string;
  readonly providerId: string;
  readonly providerName: string;
  readonly modelId: string;
  readonly count: number;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cacheHitRate: number;
  readonly avgLatencyMs: number;
  readonly p95LatencyMs: number;
}

export interface SessionUsageStat {
  readonly sessionKey: string;
  readonly sessionId: string | null;
  readonly title: string;
  readonly count: number;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cacheHitRate: number;
  readonly avgLatencyMs: number;
}

export interface DailyUsagePoint {
  readonly date: string;
  readonly label: string;
  readonly count: number;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly uncachedInputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cacheHitRate: number;
}

export interface UsageAnalyticsReport {
  readonly filteredLogs: readonly UsageLog[];
  readonly totals: UsageTotals;
  readonly byCategory: readonly CategoryUsageStat[];
  readonly byModel: readonly ModelUsageStat[];
  readonly bySession: readonly SessionUsageStat[];
  readonly dailySeries: readonly DailyUsagePoint[];
  readonly recentLogs: readonly UsageLog[];
  readonly facets: {
    readonly models: readonly string[];
    readonly providerIds: readonly string[];
    readonly sessionKeys: readonly string[];
  };
}

function calcCacheHitRate(cached: number, input: number): number {
  if (input <= 0) return 0;
  const clampedCached = Math.min(input, Math.max(0, cached));
  return Math.round((clampedCached / input) * 1000) / 10;
}

function calcPercentile(sortedAsc: readonly number[], percentile: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedAsc.length) - 1),
  );
  return Math.round(sortedAsc[idx] ?? 0);
}

function startOfLocalDay(timestamp: number): number {
  const d = new Date(timestamp);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function formatLocalDateKey(timestamp: number): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function computeCutoff(timeRange: AnalyticsTimeRange, now: number): number {
  if (timeRange === 'all') return 0;
  const dayStart = startOfLocalDay(now);
  const dayMs = 86_400_000;
  if (timeRange === 'today') return dayStart;
  if (timeRange === '7d') return dayStart - 6 * dayMs;
  return dayStart - 29 * dayMs;
}

/** 计算全维度 Token 与缓存命中率聚合报告（主对话 / 记忆总结 / 规则 Agent / 创作工坊） */
export function computeUsageAnalytics(
  logs: readonly UsageLog[],
  filter: UsageAnalyticsFilter = {},
  lookup: UsageAnalyticsLookup = {},
): UsageAnalyticsReport {
  const now = filter.now ?? Date.now();
  const timeRange = filter.timeRange ?? 'all';
  const cutoff = computeCutoff(timeRange, now);

  const modelFacetSet = new Set<string>();
  const providerFacetSet = new Set<string>();
  const sessionFacetSet = new Set<string>();
  for (const log of logs) {
    modelFacetSet.add(log.modelId);
    providerFacetSet.add(log.providerId);
    sessionFacetSet.add(log.sessionId ?? NO_SESSION_FILTER_VALUE);
  }

  const filteredLogs = logs.filter((log) => {
    if (cutoff > 0 && log.createdAt < cutoff) return false;
    if (filter.category && filter.category !== 'all' && log.category !== filter.category) {
      return false;
    }
    if (filter.modelId && filter.modelId !== 'all' && log.modelId !== filter.modelId) {
      return false;
    }
    if (filter.providerId && filter.providerId !== 'all' && log.providerId !== filter.providerId) {
      return false;
    }
    if (filter.sessionId && filter.sessionId !== 'all') {
      const key = log.sessionId ?? NO_SESSION_FILTER_VALUE;
      if (key !== filter.sessionId) return false;
    }
    return true;
  });

  let inputTokens = 0;
  let cachedTokens = 0;
  let outputTokens = 0;
  let latencySum = 0;
  const latencies: number[] = [];

  const catBuckets = new Map<
    UsageCategory,
    { count: number; input: number; cached: number; output: number; latencySum: number }
  >();
  for (const cat of ANALYTICS_CATEGORIES) {
    catBuckets.set(cat, { count: 0, input: 0, cached: 0, output: 0, latencySum: 0 });
  }

  const modelBuckets = new Map<
    string,
    {
      providerId: string;
      modelId: string;
      count: number;
      input: number;
      cached: number;
      output: number;
      latencySum: number;
      latencies: number[];
    }
  >();

  const sessionBuckets = new Map<
    string,
    {
      sessionId: string | null;
      count: number;
      input: number;
      cached: number;
      output: number;
      latencySum: number;
    }
  >();

  const dailyBuckets = new Map<
    string,
    { count: number; input: number; cached: number; output: number }
  >();

  for (const log of filteredLogs) {
    const safeCached = Math.min(log.inputTokens, Math.max(0, log.cachedTokens));
    inputTokens += log.inputTokens;
    cachedTokens += safeCached;
    outputTokens += log.outputTokens;
    latencySum += log.latencyMs;
    latencies.push(log.latencyMs);

    const cb = catBuckets.get(log.category)!;
    cb.count += 1;
    cb.input += log.inputTokens;
    cb.cached += safeCached;
    cb.output += log.outputTokens;
    cb.latencySum += log.latencyMs;

    const modelKey = `${log.providerId}::${log.modelId}`;
    const mb = modelBuckets.get(modelKey) ?? {
      providerId: log.providerId,
      modelId: log.modelId,
      count: 0,
      input: 0,
      cached: 0,
      output: 0,
      latencySum: 0,
      latencies: [],
    };
    mb.count += 1;
    mb.input += log.inputTokens;
    mb.cached += safeCached;
    mb.output += log.outputTokens;
    mb.latencySum += log.latencyMs;
    mb.latencies.push(log.latencyMs);
    modelBuckets.set(modelKey, mb);

    const sessionKey = log.sessionId ?? NO_SESSION_FILTER_VALUE;
    const sb = sessionBuckets.get(sessionKey) ?? {
      sessionId: log.sessionId,
      count: 0,
      input: 0,
      cached: 0,
      output: 0,
      latencySum: 0,
    };
    sb.count += 1;
    sb.input += log.inputTokens;
    sb.cached += safeCached;
    sb.output += log.outputTokens;
    sb.latencySum += log.latencyMs;
    sessionBuckets.set(sessionKey, sb);

    const dateKey = formatLocalDateKey(log.createdAt);
    const db = dailyBuckets.get(dateKey) ?? { count: 0, input: 0, cached: 0, output: 0 };
    db.count += 1;
    db.input += log.inputTokens;
    db.cached += safeCached;
    db.output += log.outputTokens;
    dailyBuckets.set(dateKey, db);
  }

  latencies.sort((a, b) => a - b);
  const totalTokens = inputTokens + outputTokens;
  const totals: UsageTotals = {
    count: filteredLogs.length,
    inputTokens,
    cachedTokens,
    uncachedInputTokens: Math.max(0, inputTokens - cachedTokens),
    outputTokens,
    totalTokens,
    cacheHitRate: calcCacheHitRate(cachedTokens, inputTokens),
    avgLatencyMs: filteredLogs.length > 0 ? Math.round(latencySum / filteredLogs.length) : 0,
    p50LatencyMs: calcPercentile(latencies, 50),
    p95LatencyMs: calcPercentile(latencies, 95),
  };

  const byCategory: CategoryUsageStat[] = ANALYTICS_CATEGORIES.map((category) => {
    const b = catBuckets.get(category)!;
    const catTotal = b.input + b.output;
    return {
      category,
      count: b.count,
      inputTokens: b.input,
      cachedTokens: b.cached,
      uncachedInputTokens: Math.max(0, b.input - b.cached),
      outputTokens: b.output,
      totalTokens: catTotal,
      cacheHitRate: calcCacheHitRate(b.cached, b.input),
      avgLatencyMs: b.count > 0 ? Math.round(b.latencySum / b.count) : 0,
      tokenShare: totalTokens > 0 ? Math.round((catTotal / totalTokens) * 1000) / 10 : 0,
    };
  });

  const byModel: ModelUsageStat[] = [...modelBuckets.entries()]
    .map(([key, b]) => {
      b.latencies.sort((a, c) => a - c);
      return {
        key,
        providerId: b.providerId,
        providerName: lookup.providerNames?.[b.providerId] ?? b.providerId,
        modelId: b.modelId,
        count: b.count,
        inputTokens: b.input,
        cachedTokens: b.cached,
        outputTokens: b.output,
        totalTokens: b.input + b.output,
        cacheHitRate: calcCacheHitRate(b.cached, b.input),
        avgLatencyMs: b.count > 0 ? Math.round(b.latencySum / b.count) : 0,
        p95LatencyMs: calcPercentile(b.latencies, 95),
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || b.count - a.count);

  const bySession: SessionUsageStat[] = [...sessionBuckets.entries()]
    .map(([sessionKey, b]) => ({
      sessionKey,
      sessionId: b.sessionId,
      title: b.sessionId
        ? (lookup.sessionTitles?.[b.sessionId] ?? `会话 ${b.sessionId.slice(0, 12)}`)
        : '全局任务（创作工坊 / 独立调用）',
      count: b.count,
      inputTokens: b.input,
      cachedTokens: b.cached,
      outputTokens: b.output,
      totalTokens: b.input + b.output,
      cacheHitRate: calcCacheHitRate(b.cached, b.input),
      avgLatencyMs: b.count > 0 ? Math.round(b.latencySum / b.count) : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.count - a.count);

  const dailySeries: DailyUsagePoint[] = [...dailyBuckets.entries()]
    .sort(([d1], [d2]) => d1.localeCompare(d2))
    .map(([date, b]) => ({
      date,
      label: date.slice(5),
      count: b.count,
      inputTokens: b.input,
      cachedTokens: b.cached,
      uncachedInputTokens: Math.max(0, b.input - b.cached),
      outputTokens: b.output,
      totalTokens: b.input + b.output,
      cacheHitRate: calcCacheHitRate(b.cached, b.input),
    }));

  const recentLogs = [...filteredLogs].sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);

  return {
    filteredLogs,
    totals,
    byCategory,
    byModel,
    bySession,
    dailySeries,
    recentLogs,
    facets: {
      models: [...modelFacetSet].sort(),
      providerIds: [...providerFacetSet].sort(),
      sessionKeys: [...sessionFacetSet],
    },
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** 将过滤后的用量日志导出为纯统计 CSV（不含任何密钥或提示词内容） */
export function formatUsageLogsAsCsv(
  logs: readonly UsageLog[],
  lookup: UsageAnalyticsLookup = {},
): string {
  const header = [
    'timestamp',
    'category',
    'provider',
    'modelId',
    'session',
    'inputTokens',
    'cachedTokens',
    'cacheHitRatePct',
    'outputTokens',
    'latencyMs',
  ];
  const rows = [...logs]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((log) => {
      const providerLabel = lookup.providerNames?.[log.providerId] ?? log.providerId;
      const sessionLabel = log.sessionId
        ? (lookup.sessionTitles?.[log.sessionId] ?? log.sessionId)
        : 'global';
      const rate = calcCacheHitRate(log.cachedTokens, log.inputTokens);
      return [
        new Date(log.createdAt).toISOString(),
        log.category,
        providerLabel,
        log.modelId,
        sessionLabel,
        String(log.inputTokens),
        String(log.cachedTokens),
        String(rate),
        String(log.outputTokens),
        String(log.latencyMs),
      ]
        .map(escapeCsvCell)
        .join(',');
    });
  return [header.join(','), ...rows].join('\n');
}
