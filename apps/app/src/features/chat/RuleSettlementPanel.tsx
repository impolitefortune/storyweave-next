import { AlertTriangle, CheckCircle2, Clock, Scale, Sigma, XCircle } from 'lucide-react';
import { formatConflictSource, parseRuleSettlementView } from './inspectorTypes';

interface RuleSettlementPanelProps {
  readonly rawSettlement: Record<string, unknown> | null;
}

export function RuleSettlementPanel({ rawSettlement }: RuleSettlementPanelProps) {
  const parsed = parseRuleSettlementView(rawSettlement);

  if (!parsed) {
    return (
      <div
        className="sw-control space-y-1.5 p-6 text-center text-xs"
        style={{ backgroundColor: 'var(--sw-surface-low)', color: 'var(--sw-text-muted)' }}
        data-testid="rule-settlement-empty"
      >
        <div className="font-semibold" style={{ color: 'var(--sw-text)' }}>
          上回合未产生规则引擎结算记录
        </div>
        <p>
          请在快捷参数面板切换至「叙事跑团模式」、开启「确定性规则结算」并绑定跑团规则包后发送消息。
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs" data-testid="rule-settlement-panel">
      {/* 回合概览与硬规则行动裁决 */}
      <div
        className="sw-control flex flex-wrap items-center justify-between gap-2 p-3"
        style={{
          backgroundColor: 'var(--sw-surface-low)',
          border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
        }}
      >
        <div className="flex items-center gap-2">
          <Scale className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
          <span className="font-semibold">第 {parsed.turn} 回合确定性结算</span>
        </div>

        {parsed.actionIntent && (
          <span
            className="rounded px-2 py-0.5 font-mono text-[11px]"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            意图[{parsed.actionIntent.type}]: {parsed.actionIntent.summary}
          </span>
        )}
      </div>

      {parsed.actionVerdict && (
        <div
          className="sw-control flex items-start gap-2 p-3"
          style={{
            backgroundColor: parsed.actionVerdict.allowed
              ? 'var(--sw-surface-low)'
              : 'color-mix(in srgb, var(--sw-error) 12%, transparent)',
            border: `var(--sw-border-width) solid ${parsed.actionVerdict.allowed ? 'var(--sw-outline-variant)' : 'var(--sw-error)'}`,
          }}
        >
          {parsed.actionVerdict.allowed ? (
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'var(--sw-primary)' }}
            />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--sw-error)' }} />
          )}
          <div className="space-y-0.5">
            <div className="font-semibold">
              硬规则裁决：{parsed.actionVerdict.allowed ? '放行' : '拦截'} (
              {parsed.actionVerdict.kind})
              {parsed.actionVerdict.matchedRuleId &&
                ` · 规则 ${parsed.actionVerdict.matchedRuleId}`}
            </div>
            <div style={{ color: 'var(--sw-text-muted)' }}>{parsed.actionVerdict.message}</div>
          </div>
        </div>
      )}

      {/* 周期快照 */}
      {parsed.cycles.length > 0 && (
        <div
          className="sw-control space-y-1.5 p-3"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <Clock className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
            周期推进状态
          </div>
          <div className="flex flex-wrap gap-1.5">
            {parsed.cycles.map((c) => (
              <span
                key={c.cycleId}
                className="rounded px-2 py-1 font-mono text-[11px]"
                style={{
                  backgroundColor: 'var(--sw-primary-container)',
                  color: 'var(--sw-on-primary-container)',
                }}
              >
                {c.cycleName} · {c.phaseName}（第 {c.cycleNumber} 轮，本段余 {c.remainingInPhase}）
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 基础真源 vs 有效派生数值 */}
      {parsed.statRows.length > 0 && (
        <div
          className="sw-control space-y-2 p-3"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
        >
          <div className="font-semibold">属性基础值 vs 有效派生值</div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {parsed.statRows.map((row) => {
              const hasDiff =
                row.base !== undefined && row.effective !== undefined && row.base !== row.effective;
              return (
                <div
                  key={row.key}
                  className="sw-control flex items-center justify-between px-2.5 py-1.5 font-mono text-[11px]"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                >
                  <span>{row.key}</span>
                  <span>
                    <span style={{ color: 'var(--sw-text-muted)' }}>基础 {row.base ?? '—'}</span>
                    <span className="mx-1.5">→</span>
                    <strong style={{ color: hasDiff ? 'var(--sw-primary)' : 'var(--sw-text)' }}>
                      有效 {row.effective ?? '—'}
                    </strong>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 确定性衰减记录 */}
      {parsed.decayChanges.length > 0 && (
        <div
          className="sw-control space-y-1.5 p-3"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
        >
          <div className="font-semibold">自然衰减 / 恢复变动（{parsed.decayChanges.length}）</div>
          <div className="space-y-1">
            {parsed.decayChanges.map((d) => (
              <div
                key={d.key}
                className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]"
              >
                <span>
                  {d.label} ({d.key})
                </span>
                <span className="flex items-center gap-1.5">
                  <span>
                    {d.previous} → {d.next} ({d.delta >= 0 ? `+${d.delta}` : d.delta})
                  </span>
                  {d.clamped && <span style={{ color: 'var(--sw-text-muted)' }}>[钳制]</span>}
                  {d.thresholdCrossed && (
                    <span
                      className="rounded px-1.5 py-0.2 font-sans font-semibold"
                      style={{
                        backgroundColor: 'color-mix(in srgb, var(--sw-error) 18%, transparent)',
                        color: 'var(--sw-error)',
                      }}
                    >
                      触发阈值：{d.thresholdLabel || '过低'}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 来源冲突裁决 */}
      <div
        className="sw-control space-y-2 p-3"
        style={{ backgroundColor: 'var(--sw-surface-low)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="font-semibold">冲突裁决（采纳 / 驳回）</span>
          {parsed.conflictOrder.length > 0 && (
            <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
              顺序：{parsed.conflictOrder.map(formatConflictSource).join(' > ')}
            </span>
          )}
        </div>

        {parsed.acceptedChanges.length === 0 && parsed.rejectedChanges.length === 0 ? (
          <div style={{ color: 'var(--sw-text-muted)' }}>本回合无额外状态变更提案。</div>
        ) : (
          <div className="space-y-1.5">
            {parsed.acceptedChanges.map((acc, i) => (
              <div
                key={`acc_${acc.targetKey}_${i}`}
                className="sw-control flex flex-wrap items-center justify-between gap-1 px-2.5 py-1.5"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
              >
                <span className="font-mono">
                  <strong style={{ color: 'var(--sw-primary)' }}>[采纳]</strong> {acc.targetKey} ={' '}
                  {acc.value}
                  {acc.clamped ? ' (钳制)' : ''}
                </span>
                <span style={{ color: 'var(--sw-text-muted)' }}>
                  来源：{formatConflictSource(acc.source)}
                  {acc.reason ? ` · ${acc.reason}` : ''}
                </span>
              </div>
            ))}
            {parsed.rejectedChanges.map((rej, i) => (
              <div
                key={`rej_${rej.targetKey}_${i}`}
                className="sw-control flex flex-wrap items-center justify-between gap-1 px-2.5 py-1.5"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--sw-error) 10%, transparent)',
                  color: 'var(--sw-error)',
                }}
              >
                <span className="font-mono">
                  <strong>[驳回:{rej.code}]</strong> {rej.targetKey} (
                  {formatConflictSource(rej.source)})
                </span>
                <span>{rej.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 公式求值追踪 */}
      {parsed.formulaTraces.length > 0 && (
        <div
          className="sw-control space-y-1.5 p-3"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <Sigma className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
            派生公式追踪（{parsed.formulaTraces.length}）
          </div>
          {parsed.formulaTraces.map((f) => (
            <div
              key={f.key}
              className="sw-control space-y-0.5 px-2.5 py-1.5 font-mono text-[11px]"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span>
                  {f.targetKey} = {f.expression}
                </span>
                {f.ok ? (
                  <strong style={{ color: 'var(--sw-primary)' }}>= {f.value}</strong>
                ) : (
                  <span style={{ color: 'var(--sw-error)' }}>
                    [{f.code}] {f.error}
                  </span>
                )}
              </div>
              {f.warnings.length > 0 && (
                <div className="font-sans text-[10px]" style={{ color: 'var(--sw-text-muted)' }}>
                  告警：{f.warnings.join('；')}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {parsed.issues.length > 0 && (
        <div
          className="sw-control space-y-1 p-3"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
        >
          <div className="flex items-center gap-1 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5" style={{ color: 'var(--sw-error)' }} />
            诊断提示
          </div>
          {parsed.issues.map((iss, i) => (
            <div key={`${iss.key}_${i}`} style={{ color: 'var(--sw-text-muted)' }}>
              [{iss.severity}] {iss.key}: {iss.message}
            </div>
          ))}
        </div>
      )}

      <details className="sw-control p-2.5" style={{ backgroundColor: 'var(--sw-surface-low)' }}>
        <summary className="cursor-pointer font-medium" style={{ color: 'var(--sw-text-muted)' }}>
          查看原始 ruleSettlement JSON
        </summary>
        <pre className="mt-2 max-h-48 overflow-auto font-mono text-[11px] whitespace-pre-wrap break-all">
          {JSON.stringify(rawSettlement, null, 2)}
        </pre>
      </details>
    </div>
  );
}
