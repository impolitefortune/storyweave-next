import { evaluateCycle, validateCycleDef, type CycleDef } from '@storyweave/core';
import { Clock, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { createEntityId } from '../../services/runtime';
import type { RulesOutletContext } from './rulesHelpers';

export function CyclesSubPage() {
  const { pack, updatePack } = useOutletContext<RulesOutletContext>();
  const [previewTurn, setPreviewTurn] = useState(1);

  const updateCycle = (index: number, updater: (c: CycleDef) => CycleDef) => {
    updatePack((prev) => ({
      ...prev,
      cycles: prev.cycles.map((item, i) => (i === index ? updater(item) : item)),
    }));
  };

  const handleAddCycle = () => {
    const next: CycleDef = {
      id: createEntityId('cycle'),
      name: `周期 ${pack.cycles.length + 1}`,
      phases: ['阶段一', '阶段二'],
      durations: [2, 2],
      offset: 0,
      unit: 'turn',
    };
    updatePack((prev) => ({ ...prev, cycles: [...prev.cycles, next] }));
  };

  const handleRemoveCycle = (index: number) => {
    updatePack((prev) => ({
      ...prev,
      cycles: prev.cycles.filter((_, i) => i !== index),
    }));
  };

  const handleAddPhase = (cycleIdx: number) => {
    updateCycle(cycleIdx, (c) => ({
      ...c,
      phases: [...c.phases, `阶段 ${c.phases.length + 1}`],
      durations: [...c.durations, 1],
    }));
  };

  const handleRemovePhase = (cycleIdx: number, phaseIdx: number) => {
    updateCycle(cycleIdx, (c) => {
      if (c.phases.length <= 1) return c;
      return {
        ...c,
        phases: c.phases.filter((_, i) => i !== phaseIdx),
        durations: c.durations.filter((_, i) => i !== phaseIdx),
      };
    });
  };

  return (
    <section className="flex flex-col gap-3" data-testid="rules-cycles-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">时间与环境周期</h2>
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            每个阶段与持续回合数同行成对维护（必须为正整数），彻底杜绝空时长死锁。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
            <span style={{ color: 'var(--sw-text-muted)' }}>试算回合：</span>
            <input
              type="number"
              min={1}
              value={previewTurn}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) setPreviewTurn(Math.max(1, Math.trunc(n)));
              }}
              className="sw-control w-16 px-2 py-1 text-center font-mono"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            />
          </label>
          <button
            type="button"
            onClick={handleAddCycle}
            className="sw-control flex items-center gap-1 px-3 py-1.5 font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            新增周期
          </button>
        </div>
      </div>

      {pack.cycles.length === 0 ? (
        <div className="sw-card p-6 text-center text-xs" style={{ color: 'var(--sw-text-muted)' }}>
          暂无时间或环境周期（例如昼夜交替、潮汐、天气轮换）。点击右上角「新增周期」创建。
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {pack.cycles.map((cycle, cIdx) => {
            const check = validateCycleDef(cycle);
            const snap = cycle.phases.length > 0 ? evaluateCycle(cycle, previewTurn) : null;
            const timeline = Array.from({ length: 6 }, (_, step) => {
              const t = previewTurn + step;
              return { turn: t, phase: evaluateCycle(cycle, t).phaseName };
            });

            return (
              <div key={`${cIdx}_${cycle.id}`} className="sw-card flex flex-col gap-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold" style={{ color: 'var(--sw-primary)' }}>
                    {cycle.name || cycle.id}
                  </span>
                  <button
                    type="button"
                    aria-label={`删除周期 ${cycle.name}`}
                    onClick={() => handleRemoveCycle(cIdx)}
                    className="sw-control flex h-7 w-7 items-center justify-center"
                    style={{ backgroundColor: 'var(--sw-surface-high)', color: 'var(--sw-error)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>周期名称</span>
                    <input
                      value={cycle.name}
                      onChange={(e) => updateCycle(cIdx, (c) => ({ ...c, name: e.target.value }))}
                      className="sw-control px-2 py-1"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>周期 ID</span>
                    <input
                      value={cycle.id}
                      onChange={(e) => updateCycle(cIdx, (c) => ({ ...c, id: e.target.value }))}
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>单位（如 turn）</span>
                    <input
                      value={cycle.unit}
                      onChange={(e) => updateCycle(cIdx, (c) => ({ ...c, unit: e.target.value }))}
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>起始偏移 offset</span>
                    <input
                      type="number"
                      value={cycle.offset}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n)) {
                          updateCycle(cIdx, (c) => ({ ...c, offset: Math.trunc(n) }));
                        }
                      }}
                      className="sw-control px-2 py-1 font-mono"
                      style={{ backgroundColor: 'var(--sw-surface-low)' }}
                    />
                  </label>
                </div>

                {/* 阶段与持续时长配对列表 */}
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--sw-text-muted)' }}>
                      阶段与持续时长（共 {cycle.phases.length} 段）
                    </span>
                    <button
                      type="button"
                      onClick={() => handleAddPhase(cIdx)}
                      className="sw-control flex items-center gap-1 px-2 py-0.5 text-[11px]"
                      style={{ backgroundColor: 'var(--sw-surface-high)' }}
                    >
                      <Plus className="h-3 w-3" />
                      加一段
                    </button>
                  </div>

                  {cycle.phases.map((phaseName, pIdx) => (
                    <div key={`${cIdx}_p_${pIdx}`} className="flex items-center gap-2">
                      <span
                        className="w-5 shrink-0 text-center font-mono text-[11px]"
                        style={{ color: 'var(--sw-text-muted)' }}
                      >
                        {pIdx + 1}
                      </span>
                      <input
                        aria-label={`阶段 ${pIdx + 1} 名称`}
                        value={phaseName}
                        onChange={(e) =>
                          updateCycle(cIdx, (c) => ({
                            ...c,
                            phases: c.phases.map((p, i) => (i === pIdx ? e.target.value : p)),
                          }))
                        }
                        className="sw-control min-w-0 flex-1 px-2 py-1"
                        style={{ backgroundColor: 'var(--sw-surface-low)' }}
                      />
                      <input
                        type="number"
                        min={1}
                        aria-label={`阶段 ${pIdx + 1} 持续回合`}
                        value={cycle.durations[pIdx] ?? 1}
                        onChange={(e) => {
                          const n = Math.max(1, Math.trunc(Number(e.target.value) || 1));
                          updateCycle(cIdx, (c) => ({
                            ...c,
                            durations: c.durations.map((d, i) => (i === pIdx ? n : d)),
                          }));
                        }}
                        className="sw-control w-16 px-2 py-1 text-center font-mono"
                        style={{ backgroundColor: 'var(--sw-surface-low)' }}
                      />
                      <button
                        type="button"
                        disabled={cycle.phases.length <= 1}
                        aria-label={`移除阶段 ${phaseName}`}
                        onClick={() => handleRemovePhase(cIdx, pIdx)}
                        className="sw-control flex h-7 w-7 items-center justify-center disabled:opacity-30"
                        style={{ backgroundColor: 'var(--sw-surface-high)' }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* 多回合实时推演预览 */}
                {snap && (
                  <div
                    className="sw-control space-y-1.5 p-2.5 text-xs"
                    style={{ backgroundColor: 'var(--sw-surface-low)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-semibold">
                        第 {snap.turn} 回合：{snap.phaseName}
                      </span>
                      <span
                        className="font-mono text-[11px]"
                        style={{ color: 'var(--sw-text-muted)' }}
                      >
                        第 {snap.cycleNumber} 轮 · 本段余 {snap.remainingInPhase}/
                        {snap.phaseDuration}
                        （总周期 {snap.totalPeriod}）
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {timeline.map((t) => (
                        <span
                          key={t.turn}
                          className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                          style={{
                            backgroundColor:
                              t.turn === previewTurn
                                ? 'var(--sw-primary-container)'
                                : 'var(--sw-surface-high)',
                            color:
                              t.turn === previewTurn
                                ? 'var(--sw-on-primary-container)'
                                : 'var(--sw-text-muted)',
                          }}
                        >
                          T{t.turn}:{t.phase}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {!check.ok && (
                  <div className="text-[11px]" style={{ color: 'var(--sw-error)' }}>
                    {check.errors.join('；')}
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
