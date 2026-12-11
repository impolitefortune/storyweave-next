import {
  buildRaceOverrideMatrix,
  resolveRaceAttributes,
  type RaceAttrOverride,
  type RaceOverride,
} from '@storyweave/core';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { createEntityId } from '../../services/runtime';
import type { RulesOutletContext } from './rulesHelpers';

export function RacesSubPage() {
  const { pack, updatePack } = useOutletContext<RulesOutletContext>();
  const [selectedRaceId, setSelectedRaceId] = useState<string | null>(null);

  const activeRace = useMemo(
    () => pack.races.find((r) => r.raceId === selectedRaceId) ?? pack.races[0] ?? null,
    [pack.races, selectedRaceId],
  );

  useEffect(() => {
    if (activeRace && activeRace.raceId !== selectedRaceId) {
      setSelectedRaceId(activeRace.raceId);
    }
  }, [activeRace, selectedRaceId]);

  const matrixRows = useMemo(
    () => (activeRace ? buildRaceOverrideMatrix(pack.attributes, activeRace) : []),
    [pack.attributes, activeRace],
  );

  const resolutionIssues = useMemo(
    () => (activeRace ? resolveRaceAttributes(pack.attributes, activeRace).issues : []),
    [pack.attributes, activeRace],
  );

  const updateActiveRace = (updater: (race: RaceOverride) => RaceOverride) => {
    if (!activeRace) return;
    updatePack((prev) => ({
      ...prev,
      races: prev.races.map((r) => (r.raceId === activeRace.raceId ? updater(r) : r)),
    }));
  };

  const handleAddRace = () => {
    const newRace: RaceOverride = {
      raceId: createEntityId('race'),
      name: `新种族 ${pack.races.length + 1}`,
      attrOverrides: {},
    };
    updatePack((prev) => ({ ...prev, races: [...prev.races, newRace] }));
    setSelectedRaceId(newRace.raceId);
  };

  const handleDeleteRace = (raceId: string) => {
    updatePack((prev) => ({
      ...prev,
      races: prev.races.filter((r) => r.raceId !== raceId),
    }));
    if (selectedRaceId === raceId) setSelectedRaceId(null);
  };

  const updateOverrideField = (attrKey: string, field: keyof RaceAttrOverride, rawVal: string) => {
    updateActiveRace((race) => {
      const prevEntry = { ...(race.attrOverrides[attrKey] ?? {}) };
      const trimmed = rawVal.trim();
      if (trimmed === '') {
        delete prevEntry[field];
      } else {
        const num = Number(trimmed);
        if (!Number.isFinite(num)) return race;
        prevEntry[field] = num;
      }

      const nextOverrides = { ...race.attrOverrides };
      if (
        prevEntry.min === undefined &&
        prevEntry.max === undefined &&
        prevEntry.initial === undefined
      ) {
        delete nextOverrides[attrKey];
      } else {
        nextOverrides[attrKey] = prevEntry;
      }

      return { ...race, attrOverrides: nextOverrides };
    });
  };

  const clearAttrOverride = (attrKey: string) => {
    updateActiveRace((race) => {
      const nextOverrides = { ...race.attrOverrides };
      delete nextOverrides[attrKey];
      return { ...race, attrOverrides: nextOverrides };
    });
  };

  return (
    <section className="flex flex-col gap-3" data-testid="rules-races-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">种族属性覆写矩阵</h2>
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            只填需要覆写的上下界或初始值，留空项自动继承基础属性；实时预览合并后的最终有效区间。
          </p>
        </div>
        <button
          type="button"
          onClick={handleAddRace}
          className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs font-medium"
          style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
        >
          <Plus className="h-3.5 w-3.5" />
          新增种族
        </button>
      </div>

      {pack.races.length === 0 ? (
        <div className="sw-card p-6 text-center text-xs" style={{ color: 'var(--sw-text-muted)' }}>
          尚未配置种族覆写，点击「新增种族」可为不同种族定制属性上限与初始值。
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-[14rem_1fr]">
          {/* 左侧种族列表 */}
          <div className="sw-card flex flex-col gap-1.5 p-3">
            <div className="text-xs font-medium" style={{ color: 'var(--sw-text-muted)' }}>
              种族列表（{pack.races.length}）
            </div>
            {pack.races.map((race) => {
              const selected = race.raceId === activeRace?.raceId;
              const overrideCount = Object.keys(race.attrOverrides).length;
              return (
                <button
                  key={race.raceId}
                  type="button"
                  onClick={() => setSelectedRaceId(race.raceId)}
                  className="sw-control flex items-center justify-between px-2.5 py-2 text-left text-xs"
                  style={{
                    backgroundColor: selected
                      ? 'var(--sw-primary-container)'
                      : 'var(--sw-surface-low)',
                    color: selected ? 'var(--sw-on-primary-container)' : 'var(--sw-text)',
                  }}
                >
                  <span className="truncate font-medium">{race.name}</span>
                  <span className="font-mono text-[10px] opacity-80">{overrideCount} 项</span>
                </button>
              );
            })}
          </div>

          {/* 右侧种族编辑与对照矩阵 */}
          {activeRace && (
            <div className="sw-card flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-1 flex-wrap items-center gap-2 text-xs">
                  <input
                    aria-label="种族名称"
                    value={activeRace.name}
                    onChange={(e) => updateActiveRace((r) => ({ ...r, name: e.target.value }))}
                    className="sw-control min-w-[10rem] flex-1 px-2.5 py-1.5 font-medium"
                    style={{ backgroundColor: 'var(--sw-surface-low)' }}
                  />
                  <span className="font-mono text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                    ID: {activeRace.raceId}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteRace(activeRace.raceId)}
                  className="sw-control flex items-center gap-1 px-2.5 py-1.5 text-xs"
                  style={{ backgroundColor: 'var(--sw-surface-high)', color: 'var(--sw-error)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除种族
                </button>
              </div>

              {resolutionIssues.length > 0 && (
                <div
                  className="sw-control space-y-0.5 p-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--sw-surface-low)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                >
                  {resolutionIssues.map((iss, i) => (
                    <div
                      key={`${iss.path}_${i}`}
                      style={{
                        color:
                          iss.severity === 'error' ? 'var(--sw-error)' : 'var(--sw-text-muted)',
                      }}
                    >
                      [{iss.severity === 'error' ? '错误' : '提示'}] {iss.path}: {iss.message}
                    </div>
                  ))}
                </div>
              )}

              {matrixRows.length === 0 ? (
                <div className="py-4 text-center text-xs" style={{ color: 'var(--sw-text-muted)' }}>
                  请先在「属性定义」子页添加至少一项基础属性。
                </div>
              ) : (
                <div className="space-y-2">
                  {matrixRows.map((row) => {
                    const hasOverride =
                      row.overriddenFields.min ||
                      row.overriddenFields.max ||
                      row.overriddenFields.initial;
                    return (
                      <div
                        key={row.key}
                        className="sw-control grid gap-2 p-2.5 text-xs sm:grid-cols-[9rem_1fr_auto]"
                        style={{
                          backgroundColor: 'var(--sw-surface-low)',
                          border: `var(--sw-border-width) solid ${row.valid ? 'var(--sw-outline-variant)' : 'var(--sw-error)'}`,
                        }}
                      >
                        <div>
                          <div className="font-semibold">{row.label}</div>
                          <div
                            className="font-mono text-[11px]"
                            style={{ color: 'var(--sw-text-muted)' }}
                          >
                            基础: [{row.base.min}, {row.base.max}] / {row.base.initial}
                          </div>
                          <div
                            className="font-mono text-[11px]"
                            style={{ color: row.valid ? 'var(--sw-primary)' : 'var(--sw-error)' }}
                          >
                            生效: [{row.effective.min}, {row.effective.max}] /{' '}
                            {row.effective.initial}
                          </div>
                          {row.error && (
                            <div
                              className="mt-0.5 text-[10px]"
                              style={{ color: 'var(--sw-error)' }}
                            >
                              {row.error}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                              覆写 min
                            </span>
                            <input
                              type="number"
                              value={row.override.min ?? ''}
                              placeholder={String(row.base.min)}
                              onChange={(e) => updateOverrideField(row.key, 'min', e.target.value)}
                              className="sw-control px-2 py-1 font-mono"
                              style={{ backgroundColor: 'var(--sw-surface)' }}
                            />
                          </label>
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                              覆写 max
                            </span>
                            <input
                              type="number"
                              value={row.override.max ?? ''}
                              placeholder={String(row.base.max)}
                              onChange={(e) => updateOverrideField(row.key, 'max', e.target.value)}
                              className="sw-control px-2 py-1 font-mono"
                              style={{ backgroundColor: 'var(--sw-surface)' }}
                            />
                          </label>
                          <label className="flex flex-col gap-0.5">
                            <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                              覆写初值
                            </span>
                            <input
                              type="number"
                              value={row.override.initial ?? ''}
                              placeholder={String(row.base.initial)}
                              onChange={(e) =>
                                updateOverrideField(row.key, 'initial', e.target.value)
                              }
                              className="sw-control px-2 py-1 font-mono"
                              style={{ backgroundColor: 'var(--sw-surface)' }}
                            />
                          </label>
                        </div>

                        <div className="flex items-end justify-end">
                          <button
                            type="button"
                            disabled={!hasOverride}
                            title="清除该属性覆写"
                            aria-label={`恢复 ${row.label} 继承基础值`}
                            onClick={() => clearAttrOverride(row.key)}
                            className="sw-control flex h-8 items-center gap-1 px-2 text-[11px] disabled:opacity-35"
                            style={{ backgroundColor: 'var(--sw-surface-high)' }}
                          >
                            <RotateCcw className="h-3 w-3" />
                            继承
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
