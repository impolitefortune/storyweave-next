import type { ModelRoute, ModelRouteSlot, Provider } from '@storyweave/core';

const CHAT_SLOTS: ReadonlyArray<{ readonly slot: ModelRouteSlot; readonly label: string }> = [
  { slot: 'chat_slot_1', label: '主力对话槽位 1' },
  { slot: 'chat_slot_2', label: '备用对话槽位 2' },
  { slot: 'chat_slot_3', label: '快捷对话槽位 3' },
];

const AGENT_SLOTS: ReadonlyArray<{
  readonly slot: ModelRouteSlot;
  readonly label: string;
  readonly hint: string;
}> = [
  { slot: 'rule_arbiter', label: '规则裁决代理', hint: '结构化行动意图与状态提案抽取' },
  { slot: 'director', label: '导演选人代理', hint: '群聊多角色出场调度与场景指令' },
  { slot: 'narrator', label: '独立旁白代理', hint: '多角色演绎后的客观收束旁白' },
  {
    slot: 'memory_summary',
    label: '记忆摘要代理',
    hint: '分层记忆后台并发增量总结与高价值事实提炼',
  },
  {
    slot: 'studio',
    label: '创作工坊代理',
    hint: 'AI 创作工坊对话式生成角色卡 / 世界书 / 规则包 / 状态栏模板',
  },
];

interface ModelRoutesSectionProps {
  readonly providers: readonly Provider[];
  readonly modelRoutes: readonly ModelRoute[];
  readonly onBindSlot: (slot: ModelRouteSlot, providerId: string, modelId: string) => Promise<void>;
  readonly onClearSlot: (slot: ModelRouteSlot) => Promise<void>;
}

/** 快捷聊天槽位与专用 Agent 模型槽位（专用槽位默认留空，自动沿用会话主槽位） */
export function ModelRoutesSection({
  providers,
  modelRoutes,
  onBindSlot,
  onClearSlot,
}: ModelRoutesSectionProps) {
  return (
    <>
      {/* 快捷聊天模型槽位 */}
      <section className="sw-card space-y-3 p-4" data-testid="chat-routes-section">
        <h2 className="text-sm font-semibold">快捷聊天模型槽位（在聊天快捷面板一键切换）</h2>
        {providers.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            请先在上方添加至少一个模型服务商节点。
          </p>
        ) : (
          <div className="space-y-2">
            {CHAT_SLOTS.map(({ slot, label }) => {
              const current = modelRoutes.find((r) => r.slot === slot);
              const selectedProvId = current?.providerId ?? providers[0]!.id;
              const selectedProv = providers.find((p) => p.id === selectedProvId) ?? providers[0]!;
              return (
                <div
                  key={slot}
                  className="sw-control grid items-center gap-2 p-2.5 text-xs sm:grid-cols-3"
                  style={{
                    backgroundColor: 'var(--sw-surface)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                >
                  <span className="font-medium">{label}</span>
                  <select
                    aria-label={`${label} 服务商`}
                    value={selectedProvId}
                    onChange={(e) => {
                      const nextP = providers.find((p) => p.id === e.target.value);
                      if (nextP) void onBindSlot(slot, nextP.id, nextP.defaultModel);
                    }}
                    className="sw-control px-2 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--sw-surface-high)' }}
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <input
                    key={`${slot}_${selectedProvId}_${current?.modelId ?? ''}`}
                    aria-label={`${label} 模型 ID`}
                    defaultValue={current?.modelId ?? selectedProv.defaultModel}
                    onBlur={(e) => void onBindSlot(slot, selectedProvId, e.target.value)}
                    placeholder="模型 ID"
                    className="sw-control px-2 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--sw-surface-high)' }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 专用 Agent 模型路由槽位（默认留空） */}
      <section className="sw-card space-y-3 p-4" data-testid="agent-routes-section">
        <div>
          <h2 className="text-sm font-semibold">专用 Agent 模型路由槽位（选填，默认留空）</h2>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            留空时自动复用当前会话的主聊天模型槽位；按需指定更快的轻量模型可显著降低叙事跑团多阶段耗时与成本。
          </p>
        </div>

        <div className="space-y-2">
          {AGENT_SLOTS.map(({ slot, label, hint }) => {
            const current = modelRoutes.find((r) => r.slot === slot);
            const selectedProvId = current?.providerId ?? '';
            return (
              <div
                key={slot}
                className="sw-control grid items-center gap-2 p-2.5 text-xs sm:grid-cols-[1.2fr_1fr_1fr]"
                style={{
                  backgroundColor: 'var(--sw-surface)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              >
                <div>
                  <div className="font-medium">
                    {label}{' '}
                    <span
                      className="font-mono text-[10px]"
                      style={{ color: 'var(--sw-text-muted)' }}
                    >
                      ({slot})
                    </span>
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                    {hint}
                  </div>
                </div>

                <select
                  aria-label={`${label} 服务商`}
                  disabled={providers.length === 0}
                  value={selectedProvId}
                  onChange={(e) => {
                    const nextProvId = e.target.value;
                    if (!nextProvId) {
                      void onClearSlot(slot);
                      return;
                    }
                    const nextP = providers.find((p) => p.id === nextProvId);
                    if (nextP) void onBindSlot(slot, nextP.id, nextP.defaultModel);
                  }}
                  className="sw-control px-2 py-1.5 text-xs outline-none disabled:opacity-55"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                >
                  <option value="">留空（跟随会话主模型）</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <input
                  key={`${slot}_${selectedProvId}_${current?.modelId ?? ''}`}
                  aria-label={`${label} 模型 ID`}
                  disabled={!selectedProvId}
                  defaultValue={current?.modelId ?? ''}
                  onBlur={(e) => {
                    if (!selectedProvId) return;
                    const trimmed = e.target.value.trim();
                    if (!trimmed) {
                      void onClearSlot(slot);
                      return;
                    }
                    void onBindSlot(slot, selectedProvId, trimmed);
                  }}
                  placeholder="留空自动沿用主槽位"
                  className="sw-control px-2 py-1.5 text-xs outline-none disabled:opacity-55"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                />
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
