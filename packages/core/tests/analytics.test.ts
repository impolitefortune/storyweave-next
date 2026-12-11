import { describe, expect, it } from 'vitest';
import {
  computeUsageAnalytics,
  formatUsageLogsAsCsv,
  NO_SESSION_FILTER_VALUE,
  type UsageLog,
} from '../src/index.js';

function makeLog(overrides: Partial<UsageLog> & { id: string; createdAt: number }): UsageLog {
  return {
    id: overrides.id,
    sessionId: overrides.sessionId ?? null,
    providerId: overrides.providerId ?? 'prov_a',
    modelId: overrides.modelId ?? 'deepseek-chat',
    category: overrides.category ?? 'chat',
    inputTokens: overrides.inputTokens ?? 1000,
    cachedTokens: overrides.cachedTokens ?? 0,
    outputTokens: overrides.outputTokens ?? 200,
    latencyMs: overrides.latencyMs ?? 500,
    createdAt: overrides.createdAt,
  };
}

describe('Usage Analytics Engine (Phase 5.4)', () => {
  const now = new Date(2026, 11, 11, 15, 30, 0).getTime(); // 2026-12-11 15:30 local
  const todayMorning = new Date(2026, 11, 11, 9, 0, 0).getTime();
  const threeDaysAgo = new Date(2026, 11, 8, 12, 0, 0).getTime();
  const twentyDaysAgo = new Date(2026, 10, 21, 10, 0, 0).getTime();

  const sampleLogs: UsageLog[] = [
    makeLog({
      id: 'u1',
      sessionId: 'sess_1',
      providerId: 'prov_a',
      modelId: 'deepseek-chat',
      category: 'chat',
      inputTokens: 2000,
      cachedTokens: 1500,
      outputTokens: 400,
      latencyMs: 800,
      createdAt: todayMorning,
    }),
    makeLog({
      id: 'u2',
      sessionId: 'sess_1',
      providerId: 'prov_a',
      modelId: 'deepseek-chat',
      category: 'memory',
      inputTokens: 1000,
      cachedTokens: 200,
      outputTokens: 150,
      latencyMs: 400,
      createdAt: todayMorning + 60_000,
    }),
    makeLog({
      id: 'u3',
      sessionId: 'sess_2',
      providerId: 'prov_b',
      modelId: 'claude-3-7',
      category: 'rule_agent',
      inputTokens: 1500,
      cachedTokens: 1200,
      outputTokens: 300,
      latencyMs: 1200,
      createdAt: threeDaysAgo,
    }),
    makeLog({
      id: 'u4',
      sessionId: null,
      providerId: 'prov_b',
      modelId: 'claude-3-7',
      category: 'studio',
      inputTokens: 500,
      cachedTokens: 600, // 异常上报高于 input，应自动钳制到 500 (100%)
      outputTokens: 350,
      latencyMs: 2000,
      createdAt: twentyDaysAgo,
    }),
  ];

  it('aggregates all 4 dimensions, cache hit rates, percentiles, models, sessions and daily series', () => {
    const report = computeUsageAnalytics(
      sampleLogs,
      { timeRange: 'all', now },
      {
        sessionTitles: { sess_1: '雾港调查', sess_2: '星尘群聊' },
        providerNames: { prov_a: 'DeepSeek', prov_b: 'Anthropic' },
      },
    );

    expect(report.totals.count).toBe(4);
    expect(report.totals.inputTokens).toBe(5000);
    // u4 cachedTokens 钳制到 500 -> 1500 + 200 + 1200 + 500 = 3400
    expect(report.totals.cachedTokens).toBe(3400);
    expect(report.totals.uncachedInputTokens).toBe(1600);
    expect(report.totals.outputTokens).toBe(1200);
    expect(report.totals.cacheHitRate).toBe(68);
    expect(report.totals.avgLatencyMs).toBe(1100);
    expect(report.totals.p50LatencyMs).toBe(800);
    expect(report.totals.p95LatencyMs).toBe(2000);

    const chatStat = report.byCategory.find((c) => c.category === 'chat')!;
    const studioStat = report.byCategory.find((c) => c.category === 'studio')!;
    expect(chatStat.cacheHitRate).toBe(75);
    expect(studioStat.cacheHitRate).toBe(100);
    expect(studioStat.count).toBe(1);

    expect(report.byModel).toHaveLength(2);
    expect(report.byModel[0]!.providerName).toBe('DeepSeek');
    expect(report.bySession).toHaveLength(3);
    expect(report.bySession.some((s) => s.title === '雾港调查')).toBe(true);
    expect(report.bySession.some((s) => s.sessionId === null)).toBe(true);
    expect(report.dailySeries).toHaveLength(3);
    expect(report.dailySeries[0]!.date < report.dailySeries[2]!.date).toBe(true);
  });

  it('filters correctly by timeRange, category, model, and global-no-session', () => {
    const todayReport = computeUsageAnalytics(sampleLogs, { timeRange: 'today', now });
    expect(todayReport.totals.count).toBe(2);

    const sevenDayReport = computeUsageAnalytics(sampleLogs, { timeRange: '7d', now });
    expect(sevenDayReport.totals.count).toBe(3);

    const globalStudioReport = computeUsageAnalytics(sampleLogs, {
      timeRange: 'all',
      sessionId: NO_SESSION_FILTER_VALUE,
      category: 'studio',
      now,
    });
    expect(globalStudioReport.totals.count).toBe(1);
    expect(globalStudioReport.filteredLogs[0]!.id).toBe('u4');
  });

  it('formats CSV cleanly with proper quote/comma escaping', () => {
    const csv = formatUsageLogsAsCsv(sampleLogs.slice(0, 1), {
      sessionTitles: { sess_1: '雾港, "调查"' },
      providerNames: { prov_a: 'DeepSeek' },
    });
    const lines = csv.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('cacheHitRatePct');
    expect(lines[1]).toContain('"雾港, ""调查"""');
    expect(lines[1]).toContain(',75,');
  });
});
