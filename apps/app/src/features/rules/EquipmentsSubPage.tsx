import { computeEquipmentStats, type EquipmentDef, type EquippedItemInput } from '@storyweave/core';
import { Plus, Shield, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { createEntityId } from '../../services/runtime';
import { ModifierListEditor } from './ModifierListEditor';
import type { RulesOutletContext } from './rulesHelpers';

export function EquipmentsSubPage() {
  const { pack, updatePack } = useOutletContext<RulesOutletContext>();
  const [equippedSelection, setEquippedSelection] = useState<
    Record<string, { enabled: boolean; variant: string }>
  >({});
  const [newVariantNames, setNewVariantNames] = useState<Record<string, string>>({});

  const attrKeys = useMemo(() => pack.attributes.map((a) => a.key), [pack.attributes]);

  const baseValues = useMemo(() => {
    const base: Record<string, number> = {};
    for (const a of pack.attributes) base[a.key] = a.initial;
    return base;
  }, [pack.attributes]);

  const previewResult = useMemo(() => {
    const items: EquippedItemInput[] = pack.equipments
      .filter((eq) => equippedSelection[eq.id]?.enabled ?? true)
      .map((eq) => {
        const variant = equippedSelection[eq.id]?.variant ?? '';
        return {
          equipment: eq,
          enabled: true,
          ...(variant ? { activeVariant: variant } : {}),
        };
      });
    return computeEquipmentStats(baseValues, items, { attributes: pack.attributes });
  }, [pack.equipments, pack.attributes, baseValues, equippedSelection]);

  const updateEquip = (index: number, updater: (eq: EquipmentDef) => EquipmentDef) => {
    updatePack((prev) => ({
      ...prev,
      equipments: prev.equipments.map((item, i) => (i === index ? updater(item) : item)),
    }));
  };

  const handleAddEquip = () => {
    const created: EquipmentDef = {
      id: createEntityId('eq'),
      name: `新装备 ${pack.equipments.length + 1}`,
      slot: 'accessory',
      modifiers: attrKeys[0] ? [{ attrKey: attrKeys[0], value: 10, unit: 'FLAT' }] : [],
      variants: {},
    };
    updatePack((prev) => ({ ...prev, equipments: [...prev.equipments, created] }));
  };

  const handleRemoveEquip = (index: number) => {
    updatePack((prev) => ({
      ...prev,
      equipments: prev.equipments.filter((_, i) => i !== index),
    }));
  };

  const handleAddVariant = (eqIdx: number, eqId: string) => {
    const name = (newVariantNames[eqId] ?? '').trim();
    if (!name) return;
    updateEquip(eqIdx, (eq) => ({
      ...eq,
      variants: { ...eq.variants, [name]: [] },
    }));
    setNewVariantNames((prev) => ({ ...prev, [eqId]: '' }));
  };

  const handleRemoveVariant = (eqIdx: number, variantName: string) => {
    updateEquip(eqIdx, (eq) => {
      const next = { ...eq.variants };
      delete next[variantName];
      return { ...eq, variants: next };
    });
  };

  return (
    <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]" data-testid="rules-equipments-page">
      {/* 左侧：装备与档位列表 */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">装备与档位修饰器</h2>
            <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
              严格区分固定值（FLAT）与百分比（PERCENT），聚合计算顺序无关；空档位 `[]`
              可真实清空基础加成。
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddEquip}
            className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            新增装备
          </button>
        </div>

        {pack.equipments.length === 0 ? (
          <div
            className="sw-card p-6 text-center text-xs"
            style={{ color: 'var(--sw-text-muted)' }}
          >
            暂无装备定义，点击右上角「新增装备」配置道具加成与切换档位。
          </div>
        ) : (
          pack.equipments.map((eq, idx) => {
            const variantEntries = Object.entries(eq.variants);
            return (
              <div key={`${idx}_${eq.id}`} className="sw-card flex flex-col gap-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold" style={{ color: 'var(--sw-primary)' }}>
                    {eq.name || eq.id}
                  </span>
                  <button
                    type="button"
                    aria-label={`删除装备 ${eq.name}`}
                    onClick={() => handleRemoveEquip(idx)}
                    className="sw-control flex h-7 w-7 items-center justify-center"
                    style={{ backgroundColor: 'var(--sw-surface-high)', color: 'var(--sw-error)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>名称</span>
                    <input
                      value={eq.name}
                      onChange={(e) =>
                        updateEquip(idx, (cur) => ({ ...cur, name: e.target.value }))
                      }
                      className="sw-control px-2 py-1"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>装备槽位</span>
                    <input
                      value={eq.slot}
                      onChange={(e) =>
                        updateEquip(idx, (cur) => ({ ...cur, slot: e.target.value }))
                      }
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>装备 ID</span>
                    <input
                      value={eq.id}
                      onChange={(e) => updateEquip(idx, (cur) => ({ ...cur, id: e.target.value }))}
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                </div>

                {/* 基础修正 */}
                <div
                  className="sw-control space-y-2 p-2.5"
                  style={{ backgroundColor: 'var(--sw-surface-low)' }}
                >
                  <div className="text-xs font-medium">基础修正项（默认档位）</div>
                  <ModifierListEditor
                    modifiers={eq.modifiers}
                    attrKeys={attrKeys}
                    onChange={(next) => updateEquip(idx, (cur) => ({ ...cur, modifiers: next }))}
                  />
                </div>

                {/* 可选档位 variants */}
                <div
                  className="sw-control space-y-2 p-2.5 text-xs"
                  style={{ backgroundColor: 'var(--sw-surface-low)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">切换档位（variants）</span>
                    <div className="flex items-center gap-1">
                      <input
                        value={newVariantNames[eq.id] ?? ''}
                        onChange={(e) =>
                          setNewVariantNames((prev) => ({ ...prev, [eq.id]: e.target.value }))
                        }
                        placeholder="新档位名（如：节能/过载）"
                        className="sw-control w-40 px-2 py-1 text-[11px]"
                        style={{ backgroundColor: 'var(--sw-surface)' }}
                      />
                      <button
                        type="button"
                        onClick={() => handleAddVariant(idx, eq.id)}
                        className="sw-control px-2 py-1 text-[11px]"
                        style={{ backgroundColor: 'var(--sw-surface-high)' }}
                      >
                        新增档位
                      </button>
                    </div>
                  </div>

                  {variantEntries.length === 0 ? (
                    <div className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                      无额外档位（始终应用基础修正）。
                    </div>
                  ) : (
                    variantEntries.map(([vName, vMods]) => (
                      <div
                        key={vName}
                        className="sw-control space-y-1.5 p-2"
                        style={{
                          backgroundColor: 'var(--sw-surface)',
                          border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                        }}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold">
                            档位：{vName}
                            {vMods.length === 0 && (
                              <span
                                className="ml-1.5 font-sans font-normal text-[10px]"
                                style={{ color: 'var(--sw-text-muted)' }}
                              >
                                （空数组：覆写为无加成）
                              </span>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveVariant(idx, vName)}
                            className="text-[11px]"
                            style={{ color: 'var(--sw-error)' }}
                          >
                            移除档位
                          </button>
                        </div>
                        <ModifierListEditor
                          modifiers={vMods}
                          attrKeys={attrKeys}
                          onChange={(next) =>
                            updateEquip(idx, (cur) => ({
                              ...cur,
                              variants: { ...cur.variants, [vName]: next },
                            }))
                          }
                        />
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 右侧：穿戴叠算实时试算器 */}
      <aside className="sw-card flex h-fit flex-col gap-3 p-4">
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          <Shield className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
          装备叠算预览
        </div>

        <div className="space-y-1.5 text-xs">
          {pack.equipments.map((eq) => {
            const state = equippedSelection[eq.id] ?? { enabled: true, variant: '' };
            const variantKeys = Object.keys(eq.variants);
            return (
              <div
                key={eq.id}
                className="sw-control flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5"
                style={{ backgroundColor: 'var(--sw-surface-low)' }}
              >
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={state.enabled}
                    onChange={(e) =>
                      setEquippedSelection((prev) => ({
                        ...prev,
                        [eq.id]: { ...state, enabled: e.target.checked },
                      }))
                    }
                  />
                  <span className="font-medium">{eq.name}</span>
                </label>
                {variantKeys.length > 0 && (
                  <select
                    aria-label={`${eq.name} 试算档位`}
                    value={state.variant}
                    onChange={(e) =>
                      setEquippedSelection((prev) => ({
                        ...prev,
                        [eq.id]: { ...state, variant: e.target.value },
                      }))
                    }
                    className="sw-control px-1.5 py-0.5 text-[11px]"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  >
                    <option value="">默认档位</option>
                    {variantKeys.map((vk) => (
                      <option key={vk} value={vk}>
                        档位：{vk}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            );
          })}
        </div>

        <div className="space-y-1.5 text-xs">
          <div className="font-semibold">基础值 → 有效值明细</div>
          {Object.values(previewResult.breakdown).map((row) => (
            <div
              key={row.attrKey}
              className="sw-control flex flex-wrap items-center justify-between gap-1 px-2.5 py-1.5 font-mono text-[11px]"
              style={{ backgroundColor: 'var(--sw-surface-low)' }}
            >
              <span>{row.attrKey}</span>
              <span>
                {row.base} → <strong style={{ color: 'var(--sw-primary)' }}>{row.effective}</strong>
                {(row.flatSum !== 0 || row.percentSum !== 0) && (
                  <span className="ml-1.5" style={{ color: 'var(--sw-text-muted)' }}>
                    ({row.percentSum >= 0 ? '+' : ''}
                    {row.percentSum}%, {row.flatSum >= 0 ? '+' : ''}
                    {row.flatSum})
                  </span>
                )}
                {row.clamped && (
                  <span className="ml-1" style={{ color: 'var(--sw-error)' }}>
                    [钳制]
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      </aside>
    </section>
  );
}
