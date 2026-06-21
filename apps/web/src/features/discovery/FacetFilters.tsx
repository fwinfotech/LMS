import { type CSSProperties, type ReactNode } from 'react';

import type { FacetCounts, FacetKey, FacetOption } from '../../lib/api-hooks';

/** Active facet selection, keyed by dimension. An absent/empty value means "no filter on that facet". */
export type FacetSelection = Partial<Record<FacetKey, string>>;

/** Human-readable facet group headings (047 dimensions; FR-003). */
const FACET_LABELS: Record<FacetKey, string> = {
  level: 'Level',
  language: 'Language',
  priceBand: 'Price',
  category: 'Category',
};

const FACET_ORDER: readonly FacetKey[] = ['category', 'level', 'language', 'priceBand'];

const chipBase: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '5px 11px',
  borderRadius: 999,
  fontSize: 12.5,
  fontWeight: 600,
  cursor: 'pointer',
  border: '1px solid var(--border)',
  background: 'var(--surface)',
  color: 'var(--muted)',
  lineHeight: 1.2,
};

const chipActive: CSSProperties = {
  background: 'var(--primary)',
  borderColor: 'var(--primary)',
  color: '#fff',
};

const FacetGroup = ({
  facet,
  options,
  selected,
  onToggle,
}: {
  facet: FacetKey;
  options: FacetOption[];
  selected: string | undefined;
  onToggle: (facet: FacetKey, value: string) => void;
}): ReactNode => {
  if (options.length === 0) return null;
  return (
    <fieldset
      style={{ border: 'none', margin: 0, padding: 0, marginBottom: 14 }}
      aria-label={FACET_LABELS[facet]}
    >
      <legend
        style={{
          fontSize: 11,
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '.04em',
          color: 'var(--faint)',
          marginBottom: 8,
          padding: 0,
        }}
      >
        {FACET_LABELS[facet]}
      </legend>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
        {options.map((opt) => {
          const isActive = selected === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={isActive}
              onClick={() => onToggle(facet, opt.value)}
              style={{ ...chipBase, ...(isActive ? chipActive : {}) }}
            >
              <span>{opt.value}</span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  opacity: isActive ? 0.85 : 0.6,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {opt.count}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
};

/**
 * 047 faceted refinement (FR-003/FR-004). Renders each facet dimension with its live counts; selecting
 * a chip refines the active query, re-selecting it clears that facet. The "Clear all" control resets every
 * facet. Pure/presentational — the parent owns selection state and the refetch.
 */
export const FacetFilters = ({
  facets,
  selection,
  onToggle,
  onClear,
}: {
  facets: FacetCounts | undefined;
  selection: FacetSelection;
  onToggle: (facet: FacetKey, value: string) => void;
  onClear: () => void;
}): ReactNode => {
  const hasActive = FACET_ORDER.some((f) => {
    const v = selection[f];
    return v !== undefined && v.length > 0;
  });
  const hasAnyOption =
    facets !== undefined && FACET_ORDER.some((f) => (facets[f]?.length ?? 0) > 0);

  return (
    <aside
      aria-label="Filters"
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 14,
        padding: 16,
        boxShadow: 'var(--shadow)',
        alignSelf: 'start',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 14,
        }}
      >
        <span style={{ fontSize: 14, fontWeight: 800 }}>Filters</span>
        {hasActive ? (
          <button
            type="button"
            onClick={onClear}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--primary)',
              fontSize: 12.5,
              fontWeight: 600,
              padding: 0,
            }}
          >
            Clear all
          </button>
        ) : null}
      </div>

      {hasAnyOption && facets !== undefined ? (
        FACET_ORDER.map((facet) => (
          <FacetGroup
            key={facet}
            facet={facet}
            options={facets[facet] ?? []}
            selected={selection[facet]}
            onToggle={onToggle}
          />
        ))
      ) : (
        <p style={{ color: 'var(--muted)', fontSize: 13, margin: 0 }}>
          No filters available for this search.
        </p>
      )}
    </aside>
  );
};
