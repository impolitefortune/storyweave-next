import { useMemo } from 'react';
import { useNarrativeAssetStore } from '../../stores/narrativeAssetStore';

interface CharacterRaceSelectProps {
  readonly value: string | null;
  readonly onChange: (raceId: string | null) => void;
  readonly ariaLabel?: string;
  readonly compact?: boolean;
}

interface RaceOption {
  readonly raceId: string;
  readonly label: string;
}

/** 角色卡种族绑定下拉框（自动汇聚全部规则包中的种族定义，缺省为不绑定） */
export function CharacterRaceSelect({
  value,
  onChange,
  ariaLabel = '绑定规则种族',
  compact = false,
}: CharacterRaceSelectProps) {
  const rulePacks = useNarrativeAssetStore((s) => s.rulePacks);

  const options = useMemo<readonly RaceOption[]>(() => {
    const map = new Map<string, string>();
    for (const pack of rulePacks) {
      for (const race of pack.races) {
        if (!map.has(race.raceId)) {
          map.set(race.raceId, `${race.name}（${pack.name}）`);
        }
      }
    }
    return Array.from(map.entries()).map(([raceId, label]) => ({ raceId, label }));
  }, [rulePacks]);

  const hasOrphanValue = Boolean(value && !options.some((o) => o.raceId === value));

  return (
    <select
      aria-label={ariaLabel}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value ? e.target.value : null)}
      className={
        compact
          ? 'sw-control max-w-full px-2 py-1 text-[11px] outline-none'
          : 'sw-control w-full px-3 py-2 text-xs outline-none'
      }
      style={{
        backgroundColor: compact ? 'var(--sw-surface-low)' : 'var(--sw-surface)',
        border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
      }}
    >
      <option value="">不绑定种族（使用规则包默认属性）</option>
      {hasOrphanValue && value && (
        <option value={value}>已绑定种族：{value}（未在当前规则包找到）</option>
      )}
      {options.map((opt) => (
        <option key={opt.raceId} value={opt.raceId}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}
