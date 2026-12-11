import {
  USAGE_CATEGORY_LABELS,
  type UsageAnalyticsLookup,
  type UsageAnalyticsReport,
} from '@storyweave/core';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';

interface AnalyticsChartsProps {
  readonly report: UsageAnalyticsReport;
  readonly lookup: UsageAnalyticsLookup;
}

function formatShortTime(ts: number): string {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}-${day} ${hh}:${mm}`;
}

export function AnalyticsCharts({ report, lookup }: AnalyticsChartsProps) {
  const [showLogs, setShowLogs] = useState(false);

  const series = report.dailySeries.slice(-14);
  const maxDailyTokens = Math.max(1, ...series.map((d) => d.totalTokens));
  const chartHeight = 148;
  const barWidth = 28;
  const barGap = 18;
  const svgWidth = Math.max(320, series.length * (barWidth + barGap) + 32);

  return (
    <>
      {series.length > 0 && (
        <section
          className="sw-card min-w-0 space-y-3 p-4 text-xs"
          data-testid="analytics-daily-chart"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              每日 Token 消耗与缓存命中率趋势（近 {series.length} 天）
            </span>
            <div
              className="flex flex-wrap items-center gap-3 text-[11px]"
              style={{ color: 'var(--sw-text-muted)' }}
            >
              <span className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: 'var(--sw-primary)' }}
                />
                缓存命中输入
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-sm"
                  style={{
                    backgroundColor:
                      'color-mix(in srgb, var(--sw-primary) 42%, var(--sw-surface-variant))',
                  }}
                />
                未缓存输入
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: 'var(--sw-outline)' }}
                />
                输出 Token
              </span>
            </div>
          </div>

          <div className="overflow-x-auto pb-1">
            <svg
              viewBox={`0 0 ${svgWidth} ${chartHeight + 40}`}
              className="h-44 min-w-[300px] w-full"
              role="img"
              aria-label="每日 Token 消耗与缓存命中率柱状图"
            >
              {series.map((pt, index) => {
                const x = 16 + index * (barWidth + barGap);
                const usableH = chartHeight - 24;
                const cachedH = (pt.cachedTokens / maxDailyTokens) * usableH;
                const uncachedH = (pt.uncachedInputTokens / maxDailyTokens) * usableH;
                const outH = (pt.outputTokens / maxDailyTokens) * usableH;

                const yOut = chartHeight - outH;
                const yUncached = yOut - uncachedH;
                const yCached = yUncached - cachedH;
                const topY = Math.max(12, yCached - 4);

                return (
                  <g key={pt.date}>
                    <title>
                      {`${pt.date} · 调用 ${pt.count} 次 · 总计 ${pt.totalTokens.toLocaleString()} tok（缓存命中 ${pt.cachedTokens.toLocaleString()}，命中率 ${pt.cacheHitRate}%）`}
                    </title>
                    {outH > 0 && (
                      <rect
                        x={x}
                        y={yOut}
                        width={barWidth}
                        height={Math.max(2, outH)}
                        rx={3}
                        fill="var(--sw-outline)"
                        opacity={0.75}
                      />
                    )}
                    {uncachedH > 0 && (
                      <rect
                        x={x}
                        y={yUncached}
                        width={barWidth}
                        height={Math.max(2, uncachedH)}
                        rx={3}
                        fill="var(--sw-primary)"
                        opacity={0.38}
                      />
                    )}
                    {cachedH > 0 && (
                      <rect
                        x={x}
                        y={yCached}
                        width={barWidth}
                        height={Math.max(2, cachedH)}
                        rx={3}
                        fill="var(--sw-primary)"
                      />
                    )}
                    <text
                      x={x + barWidth / 2}
                      y={topY}
                      textAnchor="middle"
                      fontSize="9"
                      fill="var(--sw-primary)"
                      fontWeight="600"
                    >
                      {pt.cacheHitRate}%
                    </text>
                    <text
                      x={x + barWidth / 2}
                      y={chartHeight + 16}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--sw-text-muted)"
                    >
                      {pt.label}
                    </text>
                    <text
                      x={x + barWidth / 2}
                      y={chartHeight + 30}
                      textAnchor="middle"
                      fontSize="9"
                      fill="var(--sw-text-muted)"
                    >
                      {pt.count}次
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        <section
          className="sw-card min-w-0 space-y-2.5 p-4 text-xs"
          data-testid="analytics-by-model"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold">按模型与服务商分布</span>
            <span style={{ color: 'var(--sw-text-muted)' }}>{report.byModel.length} 项</span>
          </div>
          {report.byModel.length === 0 ? (
            <p className="py-3 text-center" style={{ color: 'var(--sw-text-muted)' }}>
              当前筛选条件下暂无模型记录
            </p>
          ) : (
            <div className="space-y-2">
              {report.byModel.map((item) => (
                <div
                  key={item.key}
                  className="sw-control space-y-1 p-2.5"
                  style={{ backgroundColor: 'var(--sw-surface)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-medium">{item.modelId}</span>
                      <span
                        className="ml-1.5 text-[11px]"
                        style={{ color: 'var(--sw-text-muted)' }}
                      >
                        {item.providerName}
                      </span>
                    </div>
                    <span
                      className="font-mono font-semibold"
                      style={{ color: 'var(--sw-primary)' }}
                    >
                      缓存 {item.cacheHitRate}%
                    </span>
                  </div>
                  <div
                    className="flex flex-wrap justify-between gap-2 text-[11px]"
                    style={{ color: 'var(--sw-text-muted)' }}
                  >
                    <span>
                      {item.count} 次 · In {item.inputTokens.toLocaleString()}（Cache{' '}
                      {item.cachedTokens.toLocaleString()}）· Out{' '}
                      {item.outputTokens.toLocaleString()}
                    </span>
                    <span>
                      均 {item.avgLatencyMs}ms / P95 {item.p95LatencyMs}ms
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section
          className="sw-card min-w-0 space-y-2.5 p-4 text-xs"
          data-testid="analytics-by-session"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold">按会话 / 任务来源分布</span>
            <span style={{ color: 'var(--sw-text-muted)' }}>{report.bySession.length} 项</span>
          </div>
          {report.bySession.length === 0 ? (
            <p className="py-3 text-center" style={{ color: 'var(--sw-text-muted)' }}>
              当前筛选条件下暂无会话记录
            </p>
          ) : (
            <div className="space-y-2">
              {report.bySession.slice(0, 12).map((item) => (
                <div
                  key={item.sessionKey}
                  className="sw-control space-y-1 p-2.5"
                  style={{ backgroundColor: 'var(--sw-surface)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="truncate font-medium">{item.title}</span>
                    <span
                      className="font-mono font-semibold"
                      style={{ color: 'var(--sw-primary)' }}
                    >
                      缓存 {item.cacheHitRate}%
                    </span>
                  </div>
                  <div
                    className="flex flex-wrap justify-between gap-2 text-[11px]"
                    style={{ color: 'var(--sw-text-muted)' }}
                  >
                    <span>
                      {item.count} 次 · 共 {item.totalTokens.toLocaleString()} tok（Cache{' '}
                      {item.cachedTokens.toLocaleString()}）
                    </span>
                    <span>均 {item.avgLatencyMs}ms</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {report.recentLogs.length > 0 && (
        <section
          className="sw-card min-w-0 space-y-2.5 p-4 text-xs"
          data-testid="analytics-recent-logs"
        >
          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className="flex w-full items-center justify-between text-left font-semibold"
          >
            <span>最近调用明细（显示最新 {report.recentLogs.length} 条）</span>
            {showLogs ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showLogs && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left text-[11px]">
                <thead>
                  <tr style={{ color: 'var(--sw-text-muted)' }}>
                    <th className="py-1.5 pr-2 font-medium">时间</th>
                    <th className="py-1.5 pr-2 font-medium">维度</th>
                    <th className="py-1.5 pr-2 font-medium">模型 / 来源</th>
                    <th className="py-1.5 pr-2 text-right font-medium">输入</th>
                    <th className="py-1.5 pr-2 text-right font-medium">缓存(命中率)</th>
                    <th className="py-1.5 pr-2 text-right font-medium">输出</th>
                    <th className="py-1.5 text-right font-medium">耗时</th>
                  </tr>
                </thead>
                <tbody>
                  {report.recentLogs.map((log) => {
                    const hitRate =
                      log.inputTokens > 0
                        ? Math.min(
                            100,
                            Math.round((log.cachedTokens / log.inputTokens) * 1000) / 10,
                          )
                        : 0;
                    const sessionLabel = log.sessionId
                      ? (lookup.sessionTitles?.[log.sessionId] ?? log.sessionId.slice(0, 10))
                      : '全局';
                    return (
                      <tr
                        key={log.id}
                        style={{
                          borderTop: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                        }}
                      >
                        <td className="py-1.5 pr-2 font-mono whitespace-nowrap">
                          {formatShortTime(log.createdAt)}
                        </td>
                        <td className="py-1.5 pr-2 whitespace-nowrap">
                          <span
                            className="rounded px-1.5 py-0.5 text-[10px]"
                            style={{
                              backgroundColor: 'var(--sw-primary-container)',
                              color: 'var(--sw-on-primary-container)',
                            }}
                          >
                            {USAGE_CATEGORY_LABELS[log.category]}
                          </span>
                        </td>
                        <td className="py-1.5 pr-2">
                          <div className="font-mono">{log.modelId}</div>
                          <div className="text-[10px]" style={{ color: 'var(--sw-text-muted)' }}>
                            {sessionLabel}
                          </div>
                        </td>
                        <td className="py-1.5 pr-2 text-right font-mono">
                          {log.inputTokens.toLocaleString()}
                        </td>
                        <td
                          className="py-1.5 pr-2 text-right font-mono"
                          style={{
                            color: hitRate > 0 ? 'var(--sw-primary)' : 'var(--sw-text-muted)',
                          }}
                        >
                          {log.cachedTokens.toLocaleString()} ({hitRate}%)
                        </td>
                        <td className="py-1.5 pr-2 text-right font-mono">
                          {log.outputTokens.toLocaleString()}
                        </td>
                        <td className="py-1.5 text-right font-mono">{log.latencyMs}ms</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}
