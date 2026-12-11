import type { ModelRouteSlot, ReasoningEffort, Session } from '@storyweave/core';
import { Maximize2, SlidersHorizontal, X } from 'lucide-react';
import { useAppDataStore } from '../../stores/appDataStore';
import { useChatStore } from '../../stores/chatStore';
import { SessionEngineSection } from './SessionEngineSection';
import { SessionMemoryToolsSection } from './SessionMemoryToolsSection';

const SLOTS: ReadonlyArray<{ readonly slot: ModelRouteSlot; readonly label: string }> = [
  { slot: 'chat_slot_1', label: '槽位 1' },
  { slot: 'chat_slot_2', label: '槽位 2' },
  { slot: 'chat_slot_3', label: '槽位 3' },
];

const EFFORTS: ReadonlyArray<{ readonly value: ReasoningEffort; readonly label: string }> = [
  { value: 'none', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
];

interface QuickPanelSheetProps {
  readonly session: Session;
}

export function QuickPanelSheet({ session }: QuickPanelSheetProps) {
  const { quickPanelOpen, setQuickPanelOpen, immersiveMode, setImmersiveMode } = useChatStore();
  const { providers, modelRoutes, presets, worldbooks, saveModelRoute, updateSession } =
    useAppDataStore();

  if (!quickPanelOpen) return null;

  const activeRoute = modelRoutes.find((r) => r.slot === session.activeRouteSlot);
  const currentTemp = activeRoute?.params.temperature ?? 0.85;
  const currentEffort: ReasoningEffort = activeRoute?.params.reasoningEffort ?? 'none';
  const currentStream = activeRoute?.params.stream ?? true;

  const patchRouteParams = async (
    patch: Partial<{ temperature: number; reasoningEffort: ReasoningEffort; stream: boolean }>,
  ) => {
    if (!activeRoute) return;
    await saveModelRoute({
      ...activeRoute,
      params: { ...activeRoute.params, ...patch },
      updatedAt: Date.now(),
    });
  };

  const toggleBoundWorldbook = async (wbId: string) => {
    const exists = session.worldbookIds.includes(wbId);
    const nextIds = exists
      ? session.worldbookIds.filter((id) => id !== wbId)
      : [...session.worldbookIds, wbId];
    await updateSession({ ...session, worldbookIds: nextIds, updatedAt: Date.now() });
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      data-testid="quick-panel-sheet"
    >
      <div
        className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
        onClick={() => setQuickPanelOpen(false)}
      />
      <div
        className="sw-card relative z-10 max-h-[82dvh] w-full max-w-md space-y-4 overflow-y-auto p-5 shadow-2xl"
        style={{ backgroundColor: 'var(--sw-surface)' }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <SlidersHorizontal className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
            快捷参数面板
          </div>
          <button
            type="button"
            aria-label="关闭快捷面板"
            onClick={() => setQuickPanelOpen(false)}
            className="sw-control flex h-8 w-8 items-center justify-center"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3 个快捷模型槽位 */}
        <div className="space-y-1.5">
          <div className="text-xs font-medium" style={{ color: 'var(--sw-text-muted)' }}>
            快捷模型槽位
          </div>
          <div className="grid grid-cols-3 gap-2">
            {SLOTS.map(({ slot, label }) => {
              const route = modelRoutes.find((r) => r.slot === slot);
              const prov = route ? providers.find((p) => p.id === route.providerId) : undefined;
              const selected = session.activeRouteSlot === slot;
              return (
                <button
                  key={slot}
                  type="button"
                  onClick={() =>
                    void updateSession({ ...session, activeRouteSlot: slot, updatedAt: Date.now() })
                  }
                  className="sw-control flex flex-col items-start p-2 text-left text-xs"
                  style={{
                    backgroundColor: selected ? 'var(--sw-primary)' : 'var(--sw-surface-high)',
                    color: selected ? 'var(--sw-on-primary)' : 'var(--sw-text)',
                  }}
                >
                  <span className="font-semibold">{label}</span>
                  <span className="w-full truncate text-[10px] opacity-80">
                    {route ? `${prov?.name ?? ''} · ${route.modelId}` : '未绑定'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 温度与推理强度 */}
        <div className="space-y-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span>温度（Temperature）</span>
              <span className="font-mono">{currentTemp.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              disabled={!activeRoute}
              value={currentTemp}
              onChange={(e) => void patchRouteParams({ temperature: Number(e.target.value) })}
              className="w-full accent-[var(--sw-primary)]"
            />
          </div>

          <div className="space-y-1">
            <div className="text-xs">推理强度（Reasoning Effort）</div>
            <div className="grid grid-cols-4 gap-1.5">
              {EFFORTS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  disabled={!activeRoute}
                  onClick={() => void patchRouteParams({ reasoningEffort: item.value })}
                  className="sw-control py-1.5 text-xs disabled:opacity-40"
                  style={{
                    backgroundColor:
                      currentEffort === item.value
                        ? 'var(--sw-primary-container)'
                        : 'var(--sw-surface-high)',
                    color:
                      currentEffort === item.value
                        ? 'var(--sw-on-primary-container)'
                        : 'var(--sw-text)',
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 流式与沉浸阅读 */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <button
            type="button"
            disabled={!activeRoute}
            onClick={() => void patchRouteParams({ stream: !currentStream })}
            className="sw-control flex items-center justify-between px-3 py-2.5 disabled:opacity-40"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <span>流式输出</span>
            <span style={{ color: currentStream ? '#10b981' : 'var(--sw-text-muted)' }}>
              {currentStream ? '开' : '关'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setImmersiveMode(!immersiveMode);
              setQuickPanelOpen(false);
            }}
            className="sw-control flex items-center justify-between px-3 py-2.5"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <span className="flex items-center gap-1">
              <Maximize2 className="h-3.5 w-3.5" />
              沉浸模式
            </span>
            <span style={{ color: immersiveMode ? '#10b981' : 'var(--sw-text-muted)' }}>
              {immersiveMode ? '开' : '关'}
            </span>
          </button>
        </div>

        {/* 双轨引擎、叙事子阶段、规则包与状态栏模板配置 */}
        <SessionEngineSection session={session} />

        {/* 分层增量记忆窗口与 RP 工具集快捷配置 */}
        <SessionMemoryToolsSection session={session} />

        {/* 当前会话预设与附加世界书 */}
        <div
          className="space-y-2 border-t pt-3 text-xs"
          style={{ borderColor: 'var(--sw-outline-variant)' }}
        >
          <label className="block space-y-1">
            <span style={{ color: 'var(--sw-text-muted)' }}>当前会话预设</span>
            <select
              value={session.presetId ?? ''}
              onChange={(e) =>
                void updateSession({
                  ...session,
                  presetId: e.target.value || null,
                  updatedAt: Date.now(),
                })
              }
              className="sw-control w-full px-2.5 py-2 text-xs outline-none"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          {worldbooks.length > 0 && (
            <div className="space-y-1">
              <div style={{ color: 'var(--sw-text-muted)' }}>会话附加世界书</div>
              <div className="flex flex-wrap gap-1.5">
                {worldbooks.map((wb) => {
                  const active = session.worldbookIds.includes(wb.id);
                  return (
                    <button
                      key={wb.id}
                      type="button"
                      onClick={() => void toggleBoundWorldbook(wb.id)}
                      className="sw-control px-2.5 py-1 text-[11px]"
                      style={{
                        backgroundColor: active
                          ? 'var(--sw-primary-container)'
                          : 'var(--sw-surface-high)',
                      }}
                    >
                      {wb.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
