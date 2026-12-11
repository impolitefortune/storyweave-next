import type { TurnTrace, TurnTraceToolCall } from '@storyweave/core';
import { Bot, Clock, Wrench } from 'lucide-react';
import { describeAgentRole } from './inspectorTypes';

interface AgentLogsPanelProps {
  readonly logs: TurnTrace['agentLogs'];
  readonly toolCalls?: readonly TurnTraceToolCall[];
}

const TOOL_STATUS_STYLE: Record<
  TurnTraceToolCall['status'],
  { readonly label: string; readonly color: string }
> = {
  ok: { label: '成功', color: '#10b981' },
  error: { label: '异常', color: '#ef4444' },
  timeout: { label: '超时', color: '#f59e0b' },
  aborted: { label: '已取消', color: '#64748b' },
};

export function AgentLogsPanel({ logs, toolCalls = [] }: AgentLogsPanelProps) {
  if (logs.length === 0 && toolCalls.length === 0) {
    return (
      <div
        className="sw-control space-y-1.5 p-6 text-center text-xs"
        style={{ backgroundColor: 'var(--sw-surface-low)', color: 'var(--sw-text-muted)' }}
        data-testid="agent-logs-empty"
      >
        <div className="font-semibold" style={{ color: 'var(--sw-text)' }}>
          暂无 Agent I/O 追踪日志
        </div>
        <p>
          完成一轮对话后，此处将按执行顺序展示规则裁决、导演选人、各角色推演与独立旁白的 I/O
          摘要与耗时。
        </p>
      </div>
    );
  }

  const totalLatencyMs = logs.reduce((acc, item) => acc + item.latencyMs, 0);

  return (
    <div className="space-y-3 text-xs" data-testid="agent-logs-panel">
      {/* 顶部链路概览 */}
      <div
        className="sw-control flex flex-wrap items-center justify-between gap-2 p-3"
        style={{ backgroundColor: 'var(--sw-surface-low)' }}
      >
        <div className="flex items-center gap-1.5 font-semibold">
          <Bot className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
          本回合共执行 {logs.length} 次 Agent 调用
        </div>
        <div
          className="flex items-center gap-1 font-mono"
          style={{ color: 'var(--sw-text-muted)' }}
        >
          <Clock className="h-3.5 w-3.5" />
          累计耗时 {totalLatencyMs} ms
        </div>
      </div>

      {/* 工具调用结构化追踪卡片 */}
      {toolCalls.length > 0 && (
        <div
          className="sw-control space-y-2 p-3"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
          data-testid="inspector-tool-calls"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <Wrench className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
            RP 工具调用追踪（{toolCalls.length} 次）
          </div>
          <div className="space-y-1.5">
            {toolCalls.map((tc) => {
              const badge = TOOL_STATUS_STYLE[tc.status];
              return (
                <div
                  key={tc.callId}
                  className="rounded p-2"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                    <span className="font-mono font-semibold">{tc.toolName}</span>
                    <div className="flex items-center gap-2">
                      <span style={{ color: badge.color }}>{badge.label}</span>
                      <span className="font-mono" style={{ color: 'var(--sw-text-muted)' }}>
                        {tc.latencyMs} ms
                      </span>
                    </div>
                  </div>
                  <div
                    className="mt-0.5 truncate font-mono text-[10px]"
                    style={{ color: 'var(--sw-text-muted)' }}
                  >
                    参数：{tc.argsSummary || '{}'}
                  </div>
                  <div className="mt-0.5 text-[11px]">{tc.resultSummary}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 逐条 Agent 原始 I/O 卡片 */}
      <div className="space-y-2">
        {logs.map((entry, idx) => {
          const meta = describeAgentRole(entry.agent);
          return (
            <div
              key={`${entry.agent}_${idx}`}
              className="sw-control space-y-2 p-3"
              style={{
                backgroundColor: 'var(--sw-surface-high)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--sw-primary-container)',
                      color: 'var(--sw-on-primary-container)',
                    }}
                  >
                    #{idx + 1} {meta.stage}
                  </span>
                  <span className="font-semibold">{meta.label}</span>
                  <span className="font-mono text-[10px]" style={{ color: 'var(--sw-text-muted)' }}>
                    ({entry.agent})
                  </span>
                </div>
                <span className="font-mono text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                  {entry.latencyMs} ms
                </span>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div
                  className="sw-control space-y-1 p-2"
                  style={{ backgroundColor: 'var(--sw-surface-low)' }}
                >
                  <div
                    className="text-[10px] font-semibold"
                    style={{ color: 'var(--sw-text-muted)' }}
                  >
                    INPUT 摘要
                  </div>
                  <pre className="max-h-32 overflow-auto font-sans text-xs whitespace-pre-wrap break-words">
                    {entry.inputSummary || '（空）'}
                  </pre>
                </div>

                <div
                  className="sw-control space-y-1 p-2"
                  style={{ backgroundColor: 'var(--sw-surface-low)' }}
                >
                  <div
                    className="text-[10px] font-semibold"
                    style={{ color: 'var(--sw-text-muted)' }}
                  >
                    OUTPUT 摘要
                  </div>
                  <pre className="max-h-32 overflow-auto font-sans text-xs whitespace-pre-wrap break-words">
                    {entry.outputSummary || '（空）'}
                  </pre>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
