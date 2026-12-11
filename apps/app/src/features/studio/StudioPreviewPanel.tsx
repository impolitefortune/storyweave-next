import {
  evaluateFormulaList,
  STUDIO_ASSET_META,
  type SandboxStatusPayload,
  type StudioAssetKind,
  type StudioMaterializedAsset,
} from '@storyweave/core';
import { AlertTriangle, Check, Code2, Eye } from 'lucide-react';
import { useMemo, useState } from 'react';
import { StatusSandboxCard } from '../../components/StatusSandboxCard';

interface StudioPreviewPanelProps {
  readonly kind: StudioAssetKind;
  readonly asset: StudioMaterializedAsset | null;
  readonly editorJson: string;
  readonly warnings: readonly string[];
  readonly jsonError: string | null;
  readonly onEditorJsonChange: (next: string) => void;
  readonly onApplyJson: () => void;
}

export function StudioPreviewPanel({
  kind,
  asset,
  editorJson,
  warnings,
  jsonError,
  onEditorJsonChange,
  onApplyJson,
}: StudioPreviewPanelProps) {
  const [tab, setTab] = useState<'preview' | 'json'>('preview');
  const [stressPreview, setStressPreview] = useState(false);

  const ruleFormulaTraces = useMemo(() => {
    if (!asset || asset.kind !== 'rule_pack' || asset.rulePack.formulas.length === 0) return [];
    const vars: Record<string, number> = {};
    for (const a of asset.rulePack.attributes) vars[a.key] = a.initial;
    return evaluateFormulaList(asset.rulePack.formulas, vars).traces;
  }, [asset]);

  const templatePreviewPayload: SandboxStatusPayload | null = useMemo(() => {
    if (!asset || asset.kind !== 'ui_template') return null;
    if (!stressPreview) return asset.previewPayload;
    const stressedValues: Record<string, unknown> = { ...asset.previewPayload.values };
    for (const def of asset.previewPayload.meta.attributeDefs ?? []) {
      stressedValues[def.key] = Math.round(def.min + (def.max - def.min) * 0.18);
    }
    return {
      ...asset.previewPayload,
      turn: asset.previewPayload.turn + 4,
      values: stressedValues,
      meta: {
        ...asset.previewPayload.meta,
        blockedReason: '低值告警演练',
        updatedAt: Date.now(),
      },
    };
  }, [asset, stressPreview]);

  return (
    <section
      className="sw-card flex min-h-[26rem] flex-col overflow-hidden"
      data-testid="studio-preview-panel"
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
        style={{ borderBottom: 'var(--sw-border-width) solid var(--sw-outline-variant)' }}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab('preview')}
            data-testid="studio-tab-preview"
            className="sw-control flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium"
            style={
              tab === 'preview'
                ? {
                    backgroundColor: 'var(--sw-primary-container)',
                    color: 'var(--sw-on-primary-container)',
                  }
                : { backgroundColor: 'var(--sw-surface)', color: 'var(--sw-text-muted)' }
            }
          >
            <Eye className="h-3.5 w-3.5" />
            实时预览
          </button>
          <button
            type="button"
            onClick={() => setTab('json')}
            data-testid="studio-tab-json"
            className="sw-control flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium"
            style={
              tab === 'json'
                ? {
                    backgroundColor: 'var(--sw-primary-container)',
                    color: 'var(--sw-on-primary-container)',
                  }
                : { backgroundColor: 'var(--sw-surface)', color: 'var(--sw-text-muted)' }
            }
          >
            <Code2 className="h-3.5 w-3.5" />
            JSON 精修
          </button>
        </div>
        <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
          {asset ? `已通过 ${STUDIO_ASSET_META[kind].label} Schema 严格校验` : '等待生成或加载范本'}
        </span>
      </div>

      {warnings.length > 0 && (
        <div
          className="mx-3.5 mt-3 space-y-1 rounded-xl px-3 py-2 text-[11px]"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--sw-primary) 10%, var(--sw-surface))',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        >
          <div className="flex items-center gap-1 font-semibold">
            <AlertTriangle
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--sw-primary)' }}
            />
            校验提醒（{warnings.length}）
          </div>
          {warnings.map((w) => (
            <div key={w} style={{ color: 'var(--sw-text-muted)' }}>
              · {w}
            </div>
          ))}
        </div>
      )}

      {tab === 'json' ? (
        <div className="flex flex-1 flex-col gap-2.5 p-3.5">
          <textarea
            aria-label="编辑工坊资产 JSON"
            value={editorJson}
            onChange={(e) => onEditorJsonChange(e.target.value)}
            placeholder="可粘贴或直接微调资产 JSON，然后点击下方「应用并校验」即时刷新预览…"
            className="sw-control min-h-[18rem] flex-1 resize-y p-3 font-mono text-[11px] leading-relaxed outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          {jsonError && (
            <div className="text-xs" style={{ color: 'var(--sw-error)' }}>
              {jsonError}
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="studio-apply-json-btn"
              disabled={!editorJson.trim()}
              onClick={onApplyJson}
              className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-45"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            >
              <Check className="h-3.5 w-3.5" />
              应用并校验 JSON
            </button>
          </div>
        </div>
      ) : !asset ? (
        <div
          className="flex flex-1 items-center justify-center p-8 text-center text-xs"
          style={{ color: 'var(--sw-text-muted)' }}
        >
          暂无可预览的{STUDIO_ASSET_META[kind].label}
          草案。请在左侧发需求生成，或点击「加载原创范本」即刻查看效果。
        </div>
      ) : (
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
          {asset.kind === 'character' && (
            <div className="space-y-3">
              <div>
                <h3 className="text-base font-semibold">{asset.character.name}</h3>
                {asset.character.tags.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {asset.character.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full px-2 py-0.5 text-[11px]"
                        style={{
                          backgroundColor: 'var(--sw-primary-container)',
                          color: 'var(--sw-on-primary-container)',
                        }}
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {asset.character.description && (
                <div className="sw-control p-3" style={{ backgroundColor: 'var(--sw-surface)' }}>
                  <div className="mb-1 font-semibold">角色设定</div>
                  <p className="leading-relaxed whitespace-pre-wrap">
                    {asset.character.description}
                  </p>
                </div>
              )}
              {asset.character.personality && (
                <div className="sw-control p-3" style={{ backgroundColor: 'var(--sw-surface)' }}>
                  <div className="mb-1 font-semibold">性格特征</div>
                  <p className="leading-relaxed whitespace-pre-wrap">
                    {asset.character.personality}
                  </p>
                </div>
              )}
              {asset.character.scenario && (
                <div className="sw-control p-3" style={{ backgroundColor: 'var(--sw-surface)' }}>
                  <div className="mb-1 font-semibold">开场情境</div>
                  <p className="leading-relaxed whitespace-pre-wrap">{asset.character.scenario}</p>
                </div>
              )}
              {asset.character.firstMessage && (
                <div
                  className="sw-control p-3"
                  style={{
                    backgroundColor: 'var(--sw-surface)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                >
                  <div className="mb-1 font-semibold">
                    首条开场白（另含 {asset.character.alternateGreetings.length} 条备选）
                  </div>
                  <p className="leading-relaxed whitespace-pre-wrap">
                    {asset.character.firstMessage}
                  </p>
                </div>
              )}
            </div>
          )}

          {asset.kind === 'worldbook' && (
            <div className="space-y-3">
              <div>
                <h3 className="text-base font-semibold">{asset.worldbook.name}</h3>
                {asset.worldbook.description && (
                  <p className="mt-0.5" style={{ color: 'var(--sw-text-muted)' }}>
                    {asset.worldbook.description}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                {asset.entries.map((entry) => (
                  <div
                    key={entry.id}
                    className="sw-control space-y-1.5 p-3"
                    style={{
                      backgroundColor: 'var(--sw-surface)',
                      border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{entry.title}</span>
                      <span
                        className="font-mono text-[10px]"
                        style={{ color: 'var(--sw-text-muted)' }}
                      >
                        {entry.constant ? '常驻' : `关键词(${entry.keys.length})`} ·{' '}
                        {entry.position} · 概率 {entry.probability}%
                      </span>
                    </div>
                    {entry.keys.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {entry.keys.map((k) => (
                          <span
                            key={k}
                            className="rounded px-1.5 py-0.5 text-[10px]"
                            style={{ backgroundColor: 'var(--sw-surface-high)' }}
                          >
                            {k}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="leading-relaxed whitespace-pre-wrap">{entry.content}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {asset.kind === 'rule_pack' && (
            <div className="space-y-3">
              <div>
                <h3 className="text-base font-semibold">
                  {asset.rulePack.name}{' '}
                  <span
                    className="font-mono text-xs font-normal"
                    style={{ color: 'var(--sw-text-muted)' }}
                  >
                    v{asset.rulePack.version}
                  </span>
                </h3>
                {asset.rulePack.description && (
                  <p className="mt-0.5" style={{ color: 'var(--sw-text-muted)' }}>
                    {asset.rulePack.description}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {asset.rulePack.attributes.map((a) => (
                  <div
                    key={a.key}
                    className="sw-control p-2.5"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  >
                    <div className="flex justify-between font-medium">
                      <span>{a.label}</span>
                      <span className="font-mono">
                        {a.initial}
                        {a.unit}
                      </span>
                    </div>
                    <div className="mt-1 text-[10px]" style={{ color: 'var(--sw-text-muted)' }}>
                      [{a.min}, {a.max}] · 衰减{' '}
                      {a.decayPerTurn >= 0 ? `+${a.decayPerTurn}` : a.decayPerTurn}
                      {a.thresholdLabel ? ` · 阈值 ${a.thresholdValue}(${a.thresholdLabel})` : ''}
                    </div>
                  </div>
                ))}
              </div>

              {ruleFormulaTraces.length > 0 && (
                <div
                  className="sw-control space-y-1.5 p-3"
                  style={{ backgroundColor: 'var(--sw-surface)' }}
                >
                  <div className="font-semibold">派生公式初始试算</div>
                  {ruleFormulaTraces.map((tr) => (
                    <div
                      key={tr.key}
                      className="flex flex-wrap justify-between gap-2 font-mono text-[11px]"
                    >
                      <span>
                        {tr.key} = {tr.expression}
                      </span>
                      <span style={{ color: tr.ok ? 'var(--sw-primary)' : 'var(--sw-error)' }}>
                        {tr.ok ? `=> ${tr.value}` : `报错：${tr.error}`}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {asset.rulePack.cycles.length > 0 && (
                <div
                  className="sw-control space-y-1 p-3"
                  style={{ backgroundColor: 'var(--sw-surface)' }}
                >
                  <div className="font-semibold">周期推进（{asset.rulePack.cycles.length}）</div>
                  {asset.rulePack.cycles.map((c) => (
                    <div
                      key={c.id}
                      className="text-[11px]"
                      style={{ color: 'var(--sw-text-muted)' }}
                    >
                      {c.name}：{c.phases.map((p, i) => `${p}(${c.durations[i]})`).join(' → ')}
                    </div>
                  ))}
                </div>
              )}

              {(asset.rulePack.races.length > 0 || asset.rulePack.equipments.length > 0) && (
                <div
                  className="flex flex-wrap gap-2 text-[11px]"
                  style={{ color: 'var(--sw-text-muted)' }}
                >
                  <span>
                    种族覆写：{asset.rulePack.races.map((r) => r.name).join(' / ') || '无'}
                  </span>
                  <span>·</span>
                  <span>
                    装备：{asset.rulePack.equipments.map((e) => e.name).join(' / ') || '无'}
                  </span>
                </div>
              )}
            </div>
          )}

          {asset.kind === 'ui_template' && templatePreviewPayload && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold">{asset.template.name}</h3>
                  {asset.template.description && (
                    <p className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                      {asset.template.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setStressPreview((v) => !v)}
                  className="sw-control px-2.5 py-1 text-[11px]"
                  style={{ backgroundColor: 'var(--sw-surface)' }}
                >
                  {stressPreview ? '切回标准示例值' : '模拟低值告警态'}
                </button>
              </div>
              <StatusSandboxCard template={asset.template} payload={templatePreviewPayload} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
