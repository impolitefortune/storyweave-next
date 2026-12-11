import {
  BUILTIN_RPG_RULE_PACK_ID,
  BUILTIN_RPG_STATUS_TEMPLATE_ID,
  type Character,
  type EngineMode,
} from '@storyweave/core';
import { Shield, Users, X } from 'lucide-react';
import { useState } from 'react';
import { useNarrativeAssetStore } from '../../stores/narrativeAssetStore';

interface GroupComposerBarProps {
  readonly characters: readonly Character[];
  readonly selectedIds: readonly string[];
  readonly onClear: () => void;
  readonly onCreateGroup: (params: {
    readonly characterIds: readonly string[];
    readonly title?: string;
    readonly mode: EngineMode;
    readonly rulePackId: string | null;
    readonly uiTemplateId: string | null;
    readonly enablePrivateMemory: boolean;
    readonly enableDirector: boolean;
    readonly enableNarrator: boolean;
  }) => Promise<void>;
}

export function GroupComposerBar({
  characters,
  selectedIds,
  onClear,
  onCreateGroup,
}: GroupComposerBarProps) {
  const { rulePacks, uiTemplates } = useNarrativeAssetStore();

  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<EngineMode>('narrative');
  const [enablePrivateMemory, setEnablePrivateMemory] = useState(true);
  const [enableDirector, setEnableDirector] = useState(false);
  const [enableNarrator, setEnableNarrator] = useState(false);
  const [rulePackId, setRulePackId] = useState<string>(
    rulePacks.find((r) => r.id === BUILTIN_RPG_RULE_PACK_ID)?.id ?? '',
  );
  const [uiTemplateId, setUiTemplateId] = useState<string>(
    uiTemplates.find((t) => t.id === BUILTIN_RPG_STATUS_TEMPLATE_ID)?.id ?? '',
  );
  const [submitting, setSubmitting] = useState(false);

  const selectedNames = selectedIds
    .map((id) => characters.find((c) => c.id === id)?.name)
    .filter((n): n is string => Boolean(n));

  const handleSubmit = async () => {
    if (selectedIds.length < 2 || submitting) return;
    setSubmitting(true);
    try {
      await onCreateGroup({
        characterIds: selectedIds,
        ...(title.trim() ? { title: title.trim() } : {}),
        mode,
        rulePackId: mode === 'narrative' && rulePackId ? rulePackId : null,
        uiTemplateId: uiTemplateId || null,
        enablePrivateMemory,
        enableDirector,
        enableNarrator,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      className="sw-card space-y-3 p-4"
      style={{
        borderColor: 'var(--sw-primary)',
        backgroundColor: 'var(--sw-surface-high)',
      }}
      data-testid="group-composer-bar"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Users className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
          多角色群聊编组（已选 {selectedIds.length} 人，至少选 2 人）
        </div>
        <button
          type="button"
          onClick={onClear}
          className="sw-control flex items-center gap-1 px-2 py-1 text-xs"
          style={{ backgroundColor: 'var(--sw-surface)' }}
        >
          <X className="h-3.5 w-3.5" />
          退出编组
        </button>
      </div>

      {selectedNames.length > 0 && (
        <div className="flex flex-wrap gap-1.5 text-xs">
          {selectedNames.map((n, idx) => (
            <span
              key={`${n}-${idx}`}
              className="rounded-full px-2.5 py-0.5 font-medium"
              style={{
                backgroundColor: 'var(--sw-primary-container)',
                color: 'var(--sw-on-primary-container)',
              }}
            >
              {n}
            </span>
          ))}
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-3">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="群聊标题（留空自动拼接成员名）"
          className="sw-control px-2.5 py-1.5 text-xs outline-none"
          style={{
            backgroundColor: 'var(--sw-surface)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        />
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as EngineMode)}
          className="sw-control px-2.5 py-1.5 text-xs outline-none"
          style={{
            backgroundColor: 'var(--sw-surface)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        >
          <option value="narrative">叙事跑团模式（推荐）</option>
          <option value="quick">轻聊群聊模式</option>
        </select>
        <select
          value={uiTemplateId}
          onChange={(e) => setUiTemplateId(e.target.value)}
          className="sw-control px-2.5 py-1.5 text-xs outline-none"
          style={{
            backgroundColor: 'var(--sw-surface)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        >
          <option value="">不绑定状态栏模板</option>
          {uiTemplates
            .filter((t) => t.enabled)
            .map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                状态栏：{tpl.name}
              </option>
            ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={enablePrivateMemory}
            onChange={(e) => setEnablePrivateMemory(e.target.checked)}
          />
          <Shield className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
          物理级私有记忆隔离
        </label>
        {mode === 'narrative' && (
          <>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={enableDirector}
                onChange={(e) => setEnableDirector(e.target.checked)}
              />
              导演选人
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={enableNarrator}
                onChange={(e) => setEnableNarrator(e.target.checked)}
              />
              独立旁白
            </label>
            <select
              value={rulePackId}
              onChange={(e) => setRulePackId(e.target.value)}
              className="sw-control px-2 py-1 text-xs outline-none"
              style={{
                backgroundColor: 'var(--sw-surface)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <option value="">不绑定规则包</option>
              {rulePacks.map((rp) => (
                <option key={rp.id} value={rp.id}>
                  规则：{rp.name}
                </option>
              ))}
            </select>
          </>
        )}

        <button
          type="button"
          disabled={selectedIds.length < 2 || submitting}
          onClick={() => void handleSubmit()}
          className="sw-control ml-auto px-3.5 py-1.5 text-xs font-medium disabled:opacity-40"
          style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          data-testid="create-group-session-btn"
        >
          创建群聊并进入
        </button>
      </div>
    </section>
  );
}
