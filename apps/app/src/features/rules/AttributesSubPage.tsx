import {
  validateStatusAttributes,
  type DecayGranularity,
  type StatusAttrDef,
} from '@storyweave/core';
import { Plus, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { useOutletContext } from 'react-router-dom';
import type { RulesOutletContext } from './rulesHelpers';

const GRANULARITY_OPTIONS: readonly { readonly value: DecayGranularity; readonly label: string }[] =
  [
    { value: 'per_turn', label: '每回合' },
    { value: 'per_scene', label: '每场景' },
    { value: 'per_world_time', label: '每世界时间' },
  ];

function parseFiniteInput(raw: string, fallback: number): number {
  if (raw.trim() === '' || raw === '-') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function AttributesSubPage() {
  const { pack, updatePack } = useOutletContext<RulesOutletContext>();

  const issues = useMemo(() => validateStatusAttributes(pack.attributes), [pack.attributes]);

  const getAttrIssues = (idx: number, key: string) =>
    issues.filter(
      (iss) =>
        iss.path === `attributes[${idx}]` ||
        iss.path.startsWith(`attributes[${idx}].`) ||
        iss.path.includes(key),
    );

  const updateAttr = (index: number, patch: Partial<StatusAttrDef>) => {
    updatePack((prev) => ({
      ...prev,
      attributes: prev.attributes.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  };

  const handleAdd = () => {
    const used = new Set(pack.attributes.map((a) => a.key));
    let seq = pack.attributes.length + 1;
    while (used.has(`stat_${seq}`)) seq += 1;
    const nextAttr: StatusAttrDef = {
      key: `stat_${seq}`,
      label: `属性 ${seq}`,
      min: 0,
      max: 100,
      initial: 50,
      decayPerTurn: 0,
      decayGranularity: 'per_turn',
      unit: '',
    };
    updatePack((prev) => ({ ...prev, attributes: [...prev.attributes, nextAttr] }));
  };

  const handleRemove = (index: number) => {
    updatePack((prev) => ({
      ...prev,
      attributes: prev.attributes.filter((_, i) => i !== index),
    }));
  };

  return (
    <section className="flex flex-col gap-3" data-testid="rules-attributes-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">确定性属性 Schema</h2>
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            上下界 `[min, max]` 为唯一钳制真源；`decayPerTurn` 正数为每步衰减、负数为自然恢复。
          </p>
        </div>
        <button
          type="button"
          onClick={handleAdd}
          className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs font-medium"
          style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
        >
          <Plus className="h-3.5 w-3.5" />
          新增属性
        </button>
      </div>

      {pack.attributes.length === 0 ? (
        <div className="sw-card p-6 text-center text-xs" style={{ color: 'var(--sw-text-muted)' }}>
          当前规则包尚未定义属性，点击右上角「新增属性」开始配置。
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {pack.attributes.map((attr, idx) => {
            const attrIssues = getAttrIssues(idx, attr.key);
            return (
              <div key={`${idx}_${attr.key}`} className="sw-card flex flex-col gap-2.5 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-mono text-xs font-semibold"
                    style={{ color: 'var(--sw-primary)' }}
                  >
                    #{idx + 1} {attr.label || attr.key}
                  </span>
                  <button
                    type="button"
                    aria-label={`删除属性 ${attr.label || attr.key}`}
                    onClick={() => handleRemove(idx)}
                    className="sw-control flex h-7 w-7 items-center justify-center"
                    style={{ backgroundColor: 'var(--sw-surface-high)', color: 'var(--sw-error)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>标识 key</span>
                    <input
                      value={attr.key}
                      onChange={(e) => updateAttr(idx, { key: e.target.value })}
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>显示名称</span>
                    <input
                      value={attr.label}
                      onChange={(e) => updateAttr(idx, { label: e.target.value })}
                      className="sw-control px-2 py-1"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>单位（可选）</span>
                    <input
                      value={attr.unit}
                      onChange={(e) => updateAttr(idx, { unit: e.target.value })}
                      placeholder="如 % / 点"
                      className="sw-control px-2 py-1"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>下限 min</span>
                    <input
                      type="number"
                      value={attr.min}
                      onChange={(e) =>
                        updateAttr(idx, { min: parseFiniteInput(e.target.value, attr.min) })
                      }
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>上限 max</span>
                    <input
                      type="number"
                      value={attr.max}
                      onChange={(e) =>
                        updateAttr(idx, { max: parseFiniteInput(e.target.value, attr.max) })
                      }
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>初始值</span>
                    <input
                      type="number"
                      value={attr.initial}
                      onChange={(e) =>
                        updateAttr(idx, { initial: parseFiniteInput(e.target.value, attr.initial) })
                      }
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>每步衰减（正减/负加）</span>
                    <input
                      type="number"
                      value={attr.decayPerTurn}
                      onChange={(e) =>
                        updateAttr(idx, {
                          decayPerTurn: parseFiniteInput(e.target.value, attr.decayPerTurn),
                        })
                      }
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>衰减粒度</span>
                    <select
                      value={attr.decayGranularity}
                      onChange={(e) =>
                        updateAttr(idx, { decayGranularity: e.target.value as DecayGranularity })
                      }
                      className="sw-control px-2 py-1"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    >
                      {GRANULARITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>低阈值告警线（可选）</span>
                    <input
                      type="number"
                      value={attr.thresholdValue ?? ''}
                      placeholder="留空不告警"
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        if (raw === '') {
                          const { thresholdValue: _omit, ...rest } = attr;
                          updatePack((prev) => ({
                            ...prev,
                            attributes: prev.attributes.map((a, i) => (i === idx ? rest : a)),
                          }));
                          return;
                        }
                        const n = Number(raw);
                        if (Number.isFinite(n)) updateAttr(idx, { thresholdValue: n });
                      }}
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>告警状态标签</span>
                    <input
                      value={attr.thresholdLabel ?? ''}
                      placeholder="例如：精疲力竭"
                      onChange={(e) =>
                        updateAttr(idx, { thresholdLabel: e.target.value || undefined })
                      }
                      className="sw-control px-2 py-1"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                </div>

                {attrIssues.length > 0 && (
                  <div className="text-[11px]" style={{ color: 'var(--sw-error)' }}>
                    {attrIssues.map((i) => i.message).join('；')}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
