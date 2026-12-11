import type { EquipmentModifier } from '@storyweave/core';
import { Plus, Trash2 } from 'lucide-react';

interface ModifierListEditorProps {
  readonly modifiers: readonly EquipmentModifier[];
  readonly attrKeys: readonly string[];
  readonly onChange: (next: EquipmentModifier[]) => void;
}

/** 装备修正项行编辑器（明确区分固定值 FLAT 与百分比 PERCENT） */
export function ModifierListEditor({ modifiers, attrKeys, onChange }: ModifierListEditorProps) {
  const defaultKey = attrKeys[0] ?? 'hp';
  return (
    <div className="space-y-1.5">
      {modifiers.map((mod, idx) => (
        <div key={`${idx}_${mod.attrKey}`} className="flex flex-wrap items-center gap-1.5 text-xs">
          {attrKeys.length > 0 ? (
            <select
              aria-label="目标属性"
              value={attrKeys.includes(mod.attrKey) ? mod.attrKey : defaultKey}
              onChange={(e) =>
                onChange(
                  modifiers.map((m, i) => (i === idx ? { ...m, attrKey: e.target.value } : m)),
                )
              }
              className="sw-control min-w-[6.5rem] flex-1 px-2 py-1 font-mono"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            >
              {attrKeys.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          ) : (
            <input
              aria-label="目标属性键"
              value={mod.attrKey}
              onChange={(e) =>
                onChange(
                  modifiers.map((m, i) => (i === idx ? { ...m, attrKey: e.target.value } : m)),
                )
              }
              className="sw-control min-w-[6.5rem] flex-1 px-2 py-1 font-mono"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            />
          )}

          <input
            type="number"
            aria-label="修正数值"
            value={mod.value}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) {
                onChange(modifiers.map((m, i) => (i === idx ? { ...m, value: n } : m)));
              }
            }}
            className="sw-control w-20 px-2 py-1 font-mono"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          />

          <select
            aria-label="修正单位"
            value={mod.unit}
            onChange={(e) =>
              onChange(
                modifiers.map((m, i) =>
                  i === idx ? { ...m, unit: e.target.value as 'FLAT' | 'PERCENT' } : m,
                ),
              )
            }
            className="sw-control px-2 py-1 font-mono"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          >
            <option value="FLAT">固定值 FLAT</option>
            <option value="PERCENT">百分比 %</option>
          </select>

          <button
            type="button"
            aria-label="删除修正项"
            onClick={() => onChange(modifiers.filter((_, i) => i !== idx))}
            className="sw-control flex h-7 w-7 items-center justify-center"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      ))}

      <button
        type="button"
        onClick={() => onChange([...modifiers, { attrKey: defaultKey, value: 5, unit: 'FLAT' }])}
        className="sw-control flex items-center gap-1 px-2 py-1 text-[11px]"
        style={{ backgroundColor: 'var(--sw-surface-high)' }}
      >
        <Plus className="h-3 w-3" />
        添加修正项
      </button>
    </div>
  );
}
