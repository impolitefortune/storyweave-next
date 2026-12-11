import {
  computeUsageAnalytics,
  formatUsageLogsAsCsv,
  NO_SESSION_FILTER_VALUE,
  USAGE_CATEGORY_LABELS,
  type AnalyticsTimeRange,
  type UsageCategory,
} from '@storyweave/core';
import { BarChart3, Download, RotateCcw, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useAppDataStore } from '../../stores/appDataStore';
import { AnalyticsCharts } from './AnalyticsCharts';

const TIME_RANGES: ReadonlyArray<{ readonly value: AnalyticsTimeRange; readonly label: string }> = [
  { value: 'all', label: '全部时间' },
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
];

export function AnalyticsPage() {
  const { usageLogs, sessions, providers, clearUsageLogs } = useAppDataStore();
  const [timeRange, setTimeRange] = useState<AnalyticsTimeRange>('all');
  const [categoryFilter, setCategoryFilter] = useState<UsageCategory | 'all'>('all');
  const [modelFilter, setModelFilter] = useState<string>('all');
  const [sessionFilter, setSessionFilter] = useState<string>('all');

  const lookup = useMemo(() => {
    const sessionTitles: Record<string, string> = {};
    for (const s of sessions) sessionTitles[s.id] = s.title;
    const providerNames: Record<string, string> = {};
    for (const p of providers) providerNames[p.id] = p.name;
    return { sessionTitles, providerNames };
  }, [sessions, providers]);

  const report = useMemo(
    () =>
      computeUsageAnalytics(
        usageLogs,
        {
          timeRange,
          category: categoryFilter,
          modelId: modelFilter,
          sessionId: sessionFilter,
        },
        lookup,
      ),
    [usageLogs, timeRange, categoryFilter, modelFilter, sessionFilter, lookup],
  );

  const hasActiveFilter =
    timeRange !== 'all' ||
    categoryFilter !== 'all' ||
    modelFilter !== 'all' ||
    sessionFilter !== 'all';

  const handleExportCsv = () => {
    const csv = formatUsageLogsAsCsv(report.filteredLogs, lookup);
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `storyweave-usage-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 pb-8" data-testid="analytics-page">
      <section className="sw-card min-w-0 space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <BarChart3 className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--sw-primary)' }} />
            <div>
              <h1 className="text-base font-semibold">全维度 Token 与缓存命中率统计</h1>
              <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
                按主对话、记忆总结、规则 Agent 与创作工坊四维度追踪输入、缓存命中、输出 Token
                与响应耗时。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {report.filteredLogs.length > 0 && (
              <button
                type="button"
                data-testid="analytics-export-csv"
                onClick={handleExportCsv}
                className="sw-control flex items-center gap-1 px-2.5 py-1.5 text-xs"
                style={{
                  backgroundColor: 'var(--sw-surface)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              >
                <Download className="h-3.5 w-3.5" />
                导出 CSV
              </button>
            )}
            {usageLogs.length > 0 && (
              <button
                type="button"
                data-testid="analytics-clear-btn"
                onClick={() => void clearUsageLogs()}
                className="sw-control flex items-center gap-1 px-2.5 py-1.5 text-xs"
                style={{ backgroundColor: 'var(--sw-surface)', color: 'var(--sw-error)' }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                清空
              </button>
            )}
          </div>
        </div>

        {/* 多维度筛选栏 */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex flex-wrap gap-1">
            {TIME_RANGES.map((item) => {
              const active = item.value === timeRange;
              return (
                <button
                  key={item.value}
                  type="button"
                  data-testid={`analytics-range-${item.value}`}
                  onClick={() => setTimeRange(item.value)}
                  className="sw-control px-2.5 py-1 text-xs font-medium"
                  style={
                    active
                      ? { backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }
                      : { backgroundColor: 'var(--sw-surface)', color: 'var(--sw-text-muted)' }
                  }
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <select
            aria-label="按任务维度筛选"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as UsageCategory | 'all')}
            className="sw-control px-2.5 py-1 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <option value="all">全部维度</option>
            {(['chat', 'memory', 'rule_agent', 'studio'] as const).map((cat) => (
              <option key={cat} value={cat}>
                {USAGE_CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>

          <select
            aria-label="按模型筛选"
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value)}
            className="sw-control max-w-full sm:max-w-[12rem] px-2.5 py-1 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <option value="all">全部模型</option>
            {report.facets.models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            aria-label="按会话筛选"
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            className="sw-control max-w-full sm:max-w-[13rem] px-2.5 py-1 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <option value="all">全部来源</option>
            {report.facets.sessionKeys.map((key) => (
              <option key={key} value={key}>
                {key === NO_SESSION_FILTER_VALUE
                  ? '全局任务（工坊/独立）'
                  : (lookup.sessionTitles[key] ?? `会话 ${key.slice(0, 10)}`)}
              </option>
            ))}
          </select>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setTimeRange('all');
                setCategoryFilter('all');
                setModelFilter('all');
                setSessionFilter('all');
              }}
              className="sw-control flex items-center gap-1 px-2 py-1 text-[11px]"
              style={{ backgroundColor: 'var(--sw-surface)', color: 'var(--sw-primary)' }}
            >
              <RotateCcw className="h-3 w-3" />
              重置筛选
            </button>
          )}
        </div>
      </section>

      {/* 5 项核心 KPI */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-5" data-testid="analytics-kpis">
        <div className="sw-card p-3.5">
          <div className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            调用次数
          </div>
          <div className="mt-1 text-lg font-semibold">{report.totals.count.toLocaleString()}</div>
          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
            总计 {report.totals.totalTokens.toLocaleString()} tok
          </div>
        </div>

        <div className="sw-card p-3.5">
          <div className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            输入 Token
          </div>
          <div className="mt-1 text-lg font-semibold">
            {report.totals.inputTokens.toLocaleString()}
          </div>
          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
            未命中 {report.totals.uncachedInputTokens.toLocaleString()}
          </div>
        </div>

        <div className="sw-card p-3.5">
          <div className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            Prompt 缓存命中率
          </div>
          <div className="mt-1 text-lg font-semibold" style={{ color: 'var(--sw-primary)' }}>
            {report.totals.cacheHitRate}%
          </div>
          <div
            className="mt-1 h-1.5 overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${report.totals.cacheHitRate}%`,
                backgroundColor: 'var(--sw-primary)',
              }}
            />
          </div>
          <div className="mt-1 text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
            已缓存 {report.totals.cachedTokens.toLocaleString()} tok
          </div>
        </div>

        <div className="sw-card p-3.5">
          <div className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            输出 Token
          </div>
          <div className="mt-1 text-lg font-semibold">
            {report.totals.outputTokens.toLocaleString()}
          </div>
          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
            均每次{' '}
            {report.totals.count > 0
              ? Math.round(report.totals.outputTokens / report.totals.count).toLocaleString()
              : 0}{' '}
            tok
          </div>
        </div>

        <div className="sw-card col-span-2 p-3.5 sm:col-span-1">
          <div className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            响应耗时
          </div>
          <div className="mt-1 text-lg font-semibold">{report.totals.avgLatencyMs}ms</div>
          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
            P50 {report.totals.p50LatencyMs}ms · P95 {report.totals.p95LatencyMs}ms
          </div>
        </div>
      </section>

      {/* 四维度详细对比矩阵 */}
      <section className="sw-card space-y-3 p-4 text-xs" data-testid="analytics-by-category">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">四维度用量与独立缓存命中率（点击维度可下钻筛选）</span>
          <span style={{ color: 'var(--sw-text-muted)' }}>
            主对话 / 记忆总结 / 规则 Agent / 创作工坊
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {report.byCategory.map((item) => {
            const isSelected = categoryFilter === item.category;
            return (
              <button
                key={item.category}
                type="button"
                data-testid={`analytics-cat-${item.category}`}
                onClick={() =>
                  setCategoryFilter((prev) => (prev === item.category ? 'all' : item.category))
                }
                className="sw-control space-y-2 p-3 text-left transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: isSelected ? 'var(--sw-primary-container)' : 'var(--sw-surface)',
                  color: isSelected ? 'var(--sw-on-primary-container)' : 'var(--sw-text)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {USAGE_CATEGORY_LABELS[item.category]}
                    <span className="ml-1.5 font-normal opacity-75">（{item.count} 次）</span>
                  </span>
                  <span
                    className="font-mono font-semibold"
                    style={{ color: isSelected ? 'inherit' : 'var(--sw-primary)' }}
                  >
                    缓存 {item.cacheHitRate}%
                  </span>
                </div>

                <div
                  className="flex h-2 overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                >
                  <div
                    className="h-full"
                    title={`缓存命中占比 ${item.cacheHitRate}%`}
                    style={{
                      width: `${item.tokenShare}%`,
                      backgroundColor: 'var(--sw-primary)',
                      opacity: item.count > 0 ? 1 : 0.2,
                    }}
                  />
                </div>

                <div className="flex flex-wrap justify-between gap-1 text-[11px] opacity-80">
                  <span>
                    In {item.inputTokens.toLocaleString()}（Cache{' '}
                    {item.cachedTokens.toLocaleString()}）
                  </span>
                  <span>
                    Out {item.outputTokens.toLocaleString()} · 占 {item.tokenShare}% · 均{' '}
                    {item.avgLatencyMs}ms
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <AnalyticsCharts report={report} lookup={lookup} />
    </div>
  );
}
