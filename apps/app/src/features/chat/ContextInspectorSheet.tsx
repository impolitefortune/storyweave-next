import { estimateTokens } from '@storyweave/core';
import { BookOpen, Bot, Check, Copy, Eye, Scale, X } from 'lucide-react';
import { useState } from 'react';
import { useAppDataStore } from '../../stores/appDataStore';
import { useChatStore } from '../../stores/chatStore';
import { AgentLogsPanel } from './AgentLogsPanel';
import { MemoryHitsCard } from './MemoryHitsCard';
import { RuleSettlementPanel } from './RuleSettlementPanel';

type InspectorTab = 'prompt' | 'rules' | 'agents';

interface ContextInspectorSheetProps {
  readonly draftInput: string;
}

export function ContextInspectorSheet({ draftInput }: ContextInspectorSheetProps) {
  const { inspectorOpen, setInspectorOpen, previewPromptForDraft, lastTurnTrace } = useChatStore();
  const { worldbookEntries } = useAppDataStore();
  const [activeTab, setActiveTab] = useState<InspectorTab>('prompt');
  const [promptSource, setPromptSource] = useState<'live' | 'trace'>('live');
  const [copied, setCopied] = useState(false);

  if (!inspectorOpen) return null;

  const livePreview = previewPromptForDraft(draftInput);
  const displayMessages =
    promptSource === 'live'
      ? (livePreview?.messages ?? [])
      : (lastTurnTrace?.requestMessages ?? []);
  const estimatedTotal =
    promptSource === 'live'
      ? (livePreview?.estimatedTokens ?? 0)
      : displayMessages.reduce((acc, m) => acc + estimateTokens(m.content) + 4, 0);

  const hasRuleSettlement = Boolean(lastTurnTrace?.ruleSettlement);
  const agentLogCount = lastTurnTrace?.agentLogs.length ?? 0;
  const toolCalls = lastTurnTrace?.toolCalls ?? [];
  const displayMemoryHits =
    promptSource === 'live'
      ? (livePreview?.retrievedMemoryHits ?? [])
      : (lastTurnTrace?.retrievedMemoryHits ?? []);

  const handleCopyJson = () => {
    const payload =
      activeTab === 'prompt'
        ? displayMessages
        : activeTab === 'rules'
          ? (lastTurnTrace?.ruleSettlement ?? null)
          : {
              agentLogs: lastTurnTrace?.agentLogs ?? [],
              toolCalls,
            };
    void navigator.clipboard?.writeText(JSON.stringify(payload, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      data-testid="context-inspector-sheet"
    >
      <div
        className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
        onClick={() => setInspectorOpen(false)}
      />
      <div
        className="sw-card relative z-10 flex max-h-[88dvh] w-full max-w-3xl flex-col gap-3 overflow-hidden p-5 shadow-2xl"
        style={{ backgroundColor: 'var(--sw-surface)' }}
      >
        {/* 顶栏 */}
        <div className="flex shrink-0 items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Eye className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
            三合一透视调试器
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopyJson}
              className="sw-control flex items-center gap-1 px-2.5 py-1 text-xs"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              复制当前 JSON
            </button>
            <button
              type="button"
              aria-label="关闭上下文查看器"
              onClick={() => setInspectorOpen(false)}
              className="sw-control flex h-8 w-8 items-center justify-center"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 三合一主导航 Tab */}
        <div className="flex shrink-0 flex-wrap gap-1.5 text-xs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'prompt'}
            onClick={() => setActiveTab('prompt')}
            className="sw-control flex items-center gap-1.5 px-3 py-1.5 font-medium"
            style={{
              backgroundColor:
                activeTab === 'prompt' ? 'var(--sw-primary)' : 'var(--sw-surface-high)',
              color: activeTab === 'prompt' ? 'var(--sw-on-primary)' : 'var(--sw-text)',
            }}
          >
            <Eye className="h-3.5 w-3.5" />
            发包 Prompt
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'rules'}
            onClick={() => setActiveTab('rules')}
            className="sw-control flex items-center gap-1.5 px-3 py-1.5 font-medium"
            style={{
              backgroundColor:
                activeTab === 'rules' ? 'var(--sw-primary)' : 'var(--sw-surface-high)',
              color: activeTab === 'rules' ? 'var(--sw-on-primary)' : 'var(--sw-text)',
            }}
          >
            <Scale className="h-3.5 w-3.5" />
            规则结算明细
            {hasRuleSettlement && (
              <span className="h-1.5 w-1.5 rounded-full bg-current opacity-85" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'agents'}
            onClick={() => setActiveTab('agents')}
            className="sw-control flex items-center gap-1.5 px-3 py-1.5 font-medium"
            style={{
              backgroundColor:
                activeTab === 'agents' ? 'var(--sw-primary)' : 'var(--sw-surface-high)',
              color: activeTab === 'agents' ? 'var(--sw-on-primary)' : 'var(--sw-text)',
            }}
          >
            <Bot className="h-3.5 w-3.5" />
            Agent I/O 日志
            <span className="rounded-full bg-black/15 px-1.5 font-mono text-[10px]">
              {agentLogCount}
            </span>
          </button>
        </div>

        {/* 内容主体 */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
          {activeTab === 'prompt' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPromptSource('live')}
                    className="sw-control px-2.5 py-1 font-medium"
                    style={{
                      backgroundColor:
                        promptSource === 'live'
                          ? 'var(--sw-primary-container)'
                          : 'var(--sw-surface-high)',
                      color:
                        promptSource === 'live'
                          ? 'var(--sw-on-primary-container)'
                          : 'var(--sw-text)',
                    }}
                  >
                    实时发包预览
                  </button>
                  <button
                    type="button"
                    onClick={() => setPromptSource('trace')}
                    className="sw-control px-2.5 py-1 font-medium"
                    style={{
                      backgroundColor:
                        promptSource === 'trace'
                          ? 'var(--sw-primary-container)'
                          : 'var(--sw-surface-high)',
                      color:
                        promptSource === 'trace'
                          ? 'var(--sw-on-primary-container)'
                          : 'var(--sw-text)',
                    }}
                  >
                    上回合实发记录
                  </button>
                </div>
              </div>

              {/* 统计概览 */}
              <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                <div
                  className="sw-control p-2"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                >
                  <div style={{ color: 'var(--sw-text-muted)' }}>估算总 Token</div>
                  <div className="mt-0.5 text-sm font-semibold">{estimatedTotal}</div>
                </div>
                <div
                  className="sw-control p-2"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                >
                  <div style={{ color: 'var(--sw-text-muted)' }}>消息条数</div>
                  <div className="mt-0.5 text-sm font-semibold">{displayMessages.length}</div>
                </div>
                <div
                  className="sw-control p-2"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                >
                  <div style={{ color: 'var(--sw-text-muted)' }}>命中世界书</div>
                  <div className="mt-0.5 text-sm font-semibold">
                    {promptSource === 'live'
                      ? (livePreview?.worldbookHits.length ?? 0)
                      : (lastTurnTrace?.matchedWorldbookEntryIds.length ?? 0)}
                  </div>
                </div>
                <div
                  className="sw-control p-2"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                >
                  <div style={{ color: 'var(--sw-text-muted)' }}>召回记忆</div>
                  <div className="mt-0.5 text-sm font-semibold">{displayMemoryHits.length}</div>
                </div>
              </div>

              <MemoryHitsCard
                hits={displayMemoryHits}
                {...(promptSource === 'live' && livePreview
                  ? { droppedOldMessageCount: livePreview.droppedOldMessageCount }
                  : {})}
              />

              {/* 命中世界书明细 */}
              {promptSource === 'live' && livePreview && livePreview.worldbookHits.length > 0 && (
                <div
                  className="sw-control space-y-1.5 p-3"
                  style={{ backgroundColor: 'var(--sw-surface-low)' }}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    <BookOpen className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
                    本轮命中世界书（{livePreview.worldbookHits.length}）
                  </div>
                  {livePreview.worldbookHits.map((hit) => (
                    <div
                      key={hit.entryId}
                      className="flex flex-wrap items-center justify-between gap-1"
                    >
                      <span>
                        {hit.title}{' '}
                        <span style={{ color: 'var(--sw-text-muted)' }}>
                          [{hit.position}
                          {hit.position === 'at_depth' ? `@${hit.depth}` : ''} ·{' '}
                          {hit.isConstant ? '常驻' : `键: ${hit.matchedKeys.join(',')}`}]
                        </span>
                      </span>
                      <span className="font-mono" style={{ color: 'var(--sw-text-muted)' }}>
                        ~{hit.estimatedTokens} tok
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {promptSource === 'trace' &&
                lastTurnTrace &&
                lastTurnTrace.matchedWorldbookEntryIds.length > 0 && (
                  <div
                    className="sw-control space-y-1 p-3"
                    style={{ backgroundColor: 'var(--sw-surface-low)' }}
                  >
                    <div className="font-semibold">上回合命中词条</div>
                    <div className="flex flex-wrap gap-1.5">
                      {lastTurnTrace.matchedWorldbookEntryIds.map((id) => {
                        const found = worldbookEntries.find((e) => e.id === id);
                        return (
                          <span
                            key={id}
                            className="rounded px-2 py-0.5 text-[11px]"
                            style={{ backgroundColor: 'var(--sw-surface-high)' }}
                          >
                            {found?.title ?? id}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* 发包 messages 逐条透视 */}
              {displayMessages.length === 0 ? (
                <div className="py-8 text-center" style={{ color: 'var(--sw-text-muted)' }}>
                  {promptSource === 'trace' ? '当前会话尚未产生发包记录' : '暂无可预览上下文'}
                </div>
              ) : (
                <div className="space-y-2">
                  {displayMessages.map((msg, idx) => (
                    <div
                      key={`${msg.role}_${idx}`}
                      className="sw-control space-y-1 p-2.5"
                      style={{
                        backgroundColor: 'var(--sw-surface-high)',
                        border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                      }}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span
                          className="rounded px-1.5 py-0.5 font-mono font-semibold uppercase"
                          style={{
                            backgroundColor: 'var(--sw-primary-container)',
                            color: 'var(--sw-on-primary-container)',
                          }}
                        >
                          #{idx + 1} {msg.role}
                        </span>
                        <span className="font-mono" style={{ color: 'var(--sw-text-muted)' }}>
                          ~{estimateTokens(msg.content) + 4} tok
                        </span>
                      </div>
                      <pre className="max-h-40 overflow-auto font-sans text-xs whitespace-pre-wrap break-words">
                        {msg.content}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {activeTab === 'rules' && (
            <RuleSettlementPanel rawSettlement={lastTurnTrace?.ruleSettlement ?? null} />
          )}

          {activeTab === 'agents' && (
            <AgentLogsPanel logs={lastTurnTrace?.agentLogs ?? []} toolCalls={toolCalls} />
          )}
        </div>
      </div>
    </div>
  );
}
