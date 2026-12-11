import type { NavItem } from '../routes/navigation';

interface ModulePlaceholderPageProps {
  readonly item: NavItem;
}

export function ModulePlaceholderPage({ item }: ModulePlaceholderPageProps) {
  return (
    <section className="sw-card p-5">
      <div
        className="inline-block rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{
          backgroundColor: 'var(--sw-primary-container)',
          color: 'var(--sw-on-primary-container)',
        }}
      >
        计划交付：{item.plannedPhase}
      </div>
      <h1 className="mt-3 text-lg font-semibold">{item.label}</h1>
      <p className="mt-1.5 text-sm" style={{ color: 'var(--sw-text-muted)' }}>
        {item.summary}
      </p>
    </section>
  );
}
