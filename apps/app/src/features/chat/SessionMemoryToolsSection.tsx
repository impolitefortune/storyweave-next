import {
  resolveMemoryConfig,
  resolveToolConfig,
  type Session,
  type SessionMemoryConfig,
  type SessionToolConfig,
} from '@storyweave/core';
import { Brain, Wrench } from 'lucide-react';
import { useAppDataStore } from '../../stores/appDataStore';

interface SessionMemoryToolsSectionProps {
  readonly session: Session;
}

/** 聊天快捷面板中的会话级分层记忆与 RP 工具开关区 */
export function SessionMemoryToolsSection({ session }: SessionMemoryToolsSectionProps) {
  const updateSession = useAppDataStore((s) => s.updateSession);
  const memCfg = resolveMemoryConfig(session.memoryConfig);
  const toolCfg = resolveToolConfig(session.toolConfig);

  const patchMem = (patch: Partial<SessionMemoryConfig>) => {
    void updateSession({
      ...session,
      memoryConfig: { ...memCfg, ...patch },
      updatedAt: Date.now(),
    });
  };

  const patchTools = (patch: Partial<SessionToolConfig>) => {
    void updateSession({
      ...session,
      toolConfig: { ...toolCfg, ...patch },
      updatedAt: Date.now(),
    });
  };

  return (
    <div
      className="space-y-3 border-t pt-3 text-xs"
      style={{ borderColor: 'var(--sw-outline-variant)' }}
      data-testid="session-memory-tools-section"
    >
      {/* 分层记忆设置 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-medium">
            <Brain className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
            分层增量记忆
          </span>
          <label className="flex cursor-pointer items-center gap-1">
            <input
              type="checkbox"
              checked={memCfg.enabled}
              onChange={(e) => patchMem({ enabled: e.target.checked })}
            />
            <span>{memCfg.enabled ? '开' : '关'}</span>
          </label>
        </div>

        {memCfg.enabled && (
          <div className="grid grid-cols-3 gap-1.5">
            <label className="space-y-0.5">
              <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                保留近期楼层
              </span>
              <input
                type="number"
                min={4}
                max={200}
                value={memCfg.recentWindowSize}
                onChange={(e) =>
                  patchMem({
                    recentWindowSize: Math.max(4, Math.min(200, Number(e.target.value) || 16)),
                  })
                }
                className="sw-control w-full px-2 py-1 text-xs outline-none"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
              />
            </label>

            <label className="space-y-0.5">
              <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                摘要步长
              </span>
              <input
                type="number"
                min={2}
                max={60}
                value={memCfg.summaryBatchSize}
                onChange={(e) =>
                  patchMem({
                    summaryBatchSize: Math.max(2, Math.min(60, Number(e.target.value) || 6)),
                  })
                }
                className="sw-control w-full px-2 py-1 text-xs outline-none"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
              />
            </label>

            <label className="space-y-0.5">
              <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                召回 Top-K
              </span>
              <input
                type="number"
                min={1}
                max={20}
                value={memCfg.retrievalTopK}
                onChange={(e) =>
                  patchMem({
                    retrievalTopK: Math.max(1, Math.min(20, Number(e.target.value) || 5)),
                  })
                }
                className="sw-control w-full px-2 py-1 text-xs outline-none"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
              />
            </label>
          </div>
        )}

        {memCfg.enabled && (
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              checked={memCfg.autoSummarize}
              onChange={(e) => patchMem({ autoSummarize: e.target.checked })}
            />
            <span style={{ color: 'var(--sw-text-muted)' }}>
              回合结束后后台并发自动补录超出窗口的旧楼层
            </span>
          </label>
        )}
      </div>

      {/* RP 工具集快捷开关 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-medium">
            <Wrench className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
            RP 工具调用 (FC)
          </span>
          <label className="flex cursor-pointer items-center gap-1">
            <input
              type="checkbox"
              checked={toolCfg.enabled}
              onChange={(e) => patchTools({ enabled: e.target.checked })}
            />
            <span>{toolCfg.enabled ? '开' : '关'}</span>
          </label>
        </div>

        {toolCfg.enabled && (
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {(
              [
                ['enableHistorySearch', '历史原文检索'],
                ['enableDiceRoll', '确定性掷骰/抽签'],
                ['enableWebSearch', '联网检索'],
              ] as const
            ).map(([key, label]) => {
              const active = toolCfg[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => patchTools({ [key]: !active })}
                  className="sw-control px-2.5 py-1"
                  style={{
                    backgroundColor: active
                      ? 'var(--sw-primary-container)'
                      : 'var(--sw-surface-high)',
                    color: active ? 'var(--sw-on-primary-container)' : 'var(--sw-text-muted)',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
