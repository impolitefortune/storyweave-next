import type { UsageCategory } from '@storyweave/core';
import { BarChart3, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { useAppDataStore } from '../../stores/appDataStore';

const CATEGORY_LABELS: Record<UsageCategory, string> = {
  chat: '主对话',
  memory: '记忆总结',
  rule_agent: '规则推演',
  studio: '创作工坊',
};

export function AnalyticsPage() {
  const { usageLogs, clearUsageLogs } = useAppDataStore();

  const summary = useMemo(() => {
    let input = 0;
    let cached = 0;
    let output = 0;
    let latencySum = 0;
    const byCategory: Record<UsageCategory, { count: number; totalTokens: number }> = {
      chat: { count: 0, totalTokens: 0 },
      memory: { count: 0, totalTokens: 0 },
      rule_agent: { count: 0, totalTokens: 0 },
      studio: { count: 0, totalTokens: 0 },
    };
    const byModel = new Map<
      string,
      { count: number; input: number; cached: number; output: number }
    >();

    for (const log of usageLogs) {
      input += log.inputTokens;
      cached += log.cachedTokens;
      output += log.outputTokens;
      latencySum += log.latencyMs;

      const cat = byCategory[log.category];
      cat.count += 1;
      cat.totalTokens += log.inputTokens + log.outputTokens;

      const m = byModel.get(log.modelId) ?? { count: 0, input: 0, cached: 0, output: 0 };
      m.count += 1;
      m.input += log.inputTokens;
      m.cached += log.cachedTokens;
      m.output += log.outputTokens;
      byModel.set(log.modelId, m);
    }

    const cacheRate = input > 0 ? Math.round((cached / input) * 1000) / 10 : 0;
    const avgLatency = usageLogs.length > 0 ? Math.round(latencySum / usageLogs.length) : 0;
    return {
      count: usageLogs.length,
      input,
      cached,
      output,
      cacheRate,
      avgLatency,
      byCategory,
      models: [...byModel.entries()].sort(
        (a, b) => b[1].input + b[1].output - (a[1].input + a[1].output),
      ),
    };
  }, [usageLogs]);

  return (
    <div className="flex flex-1 flex-col gap-4 pb-8">
      <section className="sw-card flex items-center justify-between p-4">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
          <div>
            <h1 className="text-base font-semibold">Token 用量与缓存命中统计</h1>
            <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
              分维度追踪输入、缓存命中、输出 Token 与响应耗时。
            </p>
          </div>
        </div>
        {usageLogs.length > 0 && (
          <button
            type="button"
            onClick={() => void clearUsageLogs()}
            className="sw-control flex items-center gap-1 px-2.5 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--sw-surface)', color: 'var(--sw-error)' }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            清空
          </button>
        )}
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: '调用次数', value: String(summary.count) },
          { label: '输入 Token', value: summary.input.toLocaleString() },
          { label: '缓存命中率', value: `${summary.cacheRate}%` },
          { label: '输出 Token', value: summary.output.toLocaleString() },
        ].map((card) => (
          <div key={card.label} className="sw-card p-3.5">
            <div className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
              {card.label}
            </div>
            <div className="mt-1 text-lg font-semibold">{card.value}</div>
          </div>
        ))}
      </section>

      <section className="sw-card space-y-2.5 p-4 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-semibold">按任务类别分布</span>
          <span style={{ color: 'var(--sw-text-muted)' }}>
            累计缓存：{summary.cached.toLocaleString()} tok · 平均延迟：{summary.avgLatency}ms
          </span>
        </div>
        {(['chat', 'memory', 'rule_agent', 'studio'] as const).map((cat) => {
          const item = summary.byCategory[cat];
          const grand = Math.max(1, summary.input + summary.output);
          const pct = Math.min(100, Math.round((item.totalTokens / grand) * 100));
          return (
            <div key={cat} className="space-y-1">
              <div className="flex justify-between">
                <span>
                  {CATEGORY_LABELS[cat]}（{item.count} 次）
                </span>
                <span className="font-mono">{item.totalTokens.toLocaleString()} tok</span>
              </div>
              <div
                className="h-2 overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--sw-surface)' }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${pct}%`, backgroundColor: 'var(--sw-primary)' }}
                />
              </div>
            </div>
          );
        })}
      </section>

      {summary.models.length > 0 && (
        <section className="sw-card space-y-2 p-4 text-xs">
          <div className="font-semibold">按模型分布</div>
          {summary.models.map(([modelId, stat]) => (
            <div
              key={modelId}
              className="sw-control flex flex-wrap items-center justify-between gap-2 p-2.5"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            >
              <span className="font-mono font-medium">{modelId}</span>
              <span style={{ color: 'var(--sw-text-muted)' }}>
                {stat.count} 次 · In {stat.input.toLocaleString()}（Cache{' '}
                {stat.cached.toLocaleString()}）· Out {stat.output.toLocaleString()}
              </span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
