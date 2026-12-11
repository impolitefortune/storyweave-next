import { evaluateFormulaList, type FormulaDef } from '@storyweave/core';
import { Calculator, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import type { RulesOutletContext } from './rulesHelpers';

export function FormulasSubPage() {
  const { pack, updatePack } = useOutletContext<RulesOutletContext>();
  const [varOverrides, setVarOverrides] = useState<Record<string, number>>({});

  const baseTestVars = useMemo(() => {
    const vars: Record<string, number> = {};
    for (const attr of pack.attributes) {
      vars[attr.key] = varOverrides[attr.key] ?? attr.initial;
    }
    return vars;
  }, [pack.attributes, varOverrides]);

  const evalResult = useMemo(
    () => evaluateFormulaList(pack.formulas, baseTestVars),
    [pack.formulas, baseTestVars],
  );

  const updateFormula = (index: number, patch: Partial<FormulaDef>) => {
    updatePack((prev) => ({
      ...prev,
      formulas: prev.formulas.map((f, i) => (i === index ? { ...f, ...patch } : f)),
    }));
  };

  const handleAdd = () => {
    const sampleAttr = pack.attributes[0]?.key ?? 'hp';
    const nextIdx = pack.formulas.length + 1;
    const item: FormulaDef = {
      key: `derived_${nextIdx}`,
      targetKey: `derived_${nextIdx}`,
      expression: `round(${sampleAttr} * 1.0)`,
      description: '派生计算公式',
    };
    updatePack((prev) => ({ ...prev, formulas: [...prev.formulas, item] }));
  };

  const handleRemove = (index: number) => {
    updatePack((prev) => ({
      ...prev,
      formulas: prev.formulas.filter((_, i) => i !== index),
    }));
  };

  return (
    <section className="grid gap-4 lg:grid-cols-[1.35fr_1fr]" data-testid="rules-formulas-page">
      {/* 左侧：公式列表编辑 */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">确定性派生公式</h2>
            <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
              按顺序执行，支持 `+ - * /` 与 `min / max / clamp / abs / floor / ceil / round /
              sqrt`。
            </p>
          </div>
          <button
            type="button"
            onClick={handleAdd}
            className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            新增公式
          </button>
        </div>

        {pack.formulas.length === 0 ? (
          <div
            className="sw-card p-6 text-center text-xs"
            style={{ color: 'var(--sw-text-muted)' }}
          >
            暂无派生公式。添加后将在每回合属性与装备结算后自动算出只读派生值。
          </div>
        ) : (
          pack.formulas.map((formula, idx) => {
            const trace = evalResult.traces[idx];
            return (
              <div key={`${idx}_${formula.key}`} className="sw-card flex flex-col gap-2.5 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-mono text-xs font-semibold"
                    style={{ color: 'var(--sw-primary)' }}
                  >
                    #{idx + 1} {formula.key || '未命名公式'}
                  </span>
                  <button
                    type="button"
                    aria-label={`删除公式 ${formula.key}`}
                    onClick={() => handleRemove(idx)}
                    className="sw-control flex h-7 w-7 items-center justify-center"
                    style={{ backgroundColor: 'var(--sw-surface-high)', color: 'var(--sw-error)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>公式标识 key</span>
                    <input
                      value={formula.key}
                      onChange={(e) => updateFormula(idx, { key: e.target.value })}
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>写入目标键 targetKey</span>
                    <input
                      value={formula.targetKey ?? ''}
                      placeholder="留空默认同 key"
                      onChange={(e) =>
                        updateFormula(idx, { targetKey: e.target.value.trim() || undefined })
                      }
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1 text-xs">
                  <span style={{ color: 'var(--sw-text-muted)' }}>算术表达式</span>
                  <input
                    value={formula.expression}
                    onChange={(e) => updateFormula(idx, { expression: e.target.value })}
                    className="sw-control px-2.5 py-1.5 font-mono"
                    style={{ backgroundColor: 'var(--sw-surface-low)' }}
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span style={{ color: 'var(--sw-text-muted)' }}>公式说明</span>
                  <input
                    value={formula.description}
                    onChange={(e) => updateFormula(idx, { description: e.target.value })}
                    className="sw-control px-2 py-1"
                    style={{ backgroundColor: 'var(--sw-surface-low)' }}
                  />
                </label>

                {trace && (
                  <div
                    className="sw-control flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                    style={{
                      backgroundColor: 'var(--sw-surface-low)',
                      border: `var(--sw-border-width) solid ${trace.ok ? 'var(--sw-outline-variant)' : 'var(--sw-error)'}`,
                    }}
                  >
                    {trace.ok ? (
                      <span className="font-mono" style={{ color: 'var(--sw-primary)' }}>
                        试算结果：{trace.targetKey} = {trace.value}
                      </span>
                    ) : (
                      <span style={{ color: 'var(--sw-error)' }}>
                        [{trace.code}] {trace.error}
                      </span>
                    )}
                    {trace.warnings.length > 0 && (
                      <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                        告警：{trace.warnings.join('；')}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* 右侧：实时变量试算沙箱 */}
      <aside className="sw-card flex h-fit flex-col gap-3 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <Calculator className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
            实时公式试算器
          </div>
          <button
            type="button"
            onClick={() => setVarOverrides({})}
            className="sw-control flex items-center gap-1 px-2 py-1 text-[11px]"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <RotateCcw className="h-3 w-3" />
            重置初值
          </button>
        </div>

        <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
          调整下方临时输入数值，验证所有派生公式是否存在除零、未知变量或边界错误（不改动属性定义）。
        </p>

        <div className="grid grid-cols-2 gap-2 text-xs">
          {pack.attributes.map((attr) => (
            <label key={attr.key} className="flex flex-col gap-1">
              <span className="truncate" style={{ color: 'var(--sw-text-muted)' }}>
                {attr.label} ({attr.key})
              </span>
              <input
                type="number"
                value={baseTestVars[attr.key] ?? attr.initial}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) {
                    setVarOverrides((prev) => ({ ...prev, [attr.key]: n }));
                  }
                }}
                className="sw-control px-2 py-1 font-mono"
                style={{ backgroundColor: 'var(--sw-surface-low)' }}
              />
            </label>
          ))}
        </div>

        <div
          className="sw-control space-y-1.5 p-3 text-xs"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
        >
          <div className="font-semibold">最终变量表快照</div>
          <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
            {Object.entries(evalResult.values).map(([k, v]) => (
              <span
                key={k}
                className="rounded px-2 py-0.5"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
              >
                {k}: {v}
              </span>
            ))}
          </div>
        </div>
      </aside>
    </section>
  );
}
