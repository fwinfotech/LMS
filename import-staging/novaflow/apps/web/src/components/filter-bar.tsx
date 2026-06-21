import {
  addPredicate,
  type Collection,
  COLLECTIONS,
  FILTER_OPERATORS,
  type FilterPredicate,
  type FilterState,
  type Operator,
  removePredicate,
  setText,
} from '@novaflow/view-blocks';
import { type FormEvent, useState } from 'react';

import { t } from '../ui';

/**
 * The filter bar (045 US1): a collection selector + predicate chips + a free-text box, a THIN shell
 * over the framework-agnostic filter-model. It emits a {@link FilterState}; it never builds NovaQL or
 * queries the server itself (the shell/hook do that). me()/now() are offered as values; the server
 * resolves them.
 */
export interface FilterBarProps {
  collection: Collection;
  onCollectionChange: (c: Collection) => void;
  filters: FilterState;
  onFiltersChange: (f: FilterState) => void;
}

const inputStyle: React.CSSProperties = {
  background: t.surface,
  color: t.text,
  border: `1px solid ${t.border}`,
  borderRadius: t.radiusSm,
  padding: `${t.space1} ${t.space2}`,
  fontSize: t.fontSm,
};

export function FilterBar({ collection, onCollectionChange, filters, onFiltersChange }: FilterBarProps) {
  const [field, setField] = useState('status');
  const [op, setOp] = useState<Operator>('eq');
  const [value, setValue] = useState('');

  const submitPredicate = (e: FormEvent) => {
    e.preventDefault();
    if (!field) return;
    const predicate: FilterPredicate = { field, op, value };
    onFiltersChange(addPredicate(filters, predicate));
    setValue('');
  };

  return (
    <div
      role="group"
      aria-label="Filters"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: t.space2,
        padding: t.space3,
        borderBottom: `1px solid ${t.border}`,
        background: t.surface,
      }}
    >
      <label style={{ display: 'flex', alignItems: 'center', gap: t.space1, fontSize: t.fontXs, color: t.textMuted }}>
        Collection
        <select
          aria-label="Collection"
          value={collection}
          onChange={(e) => onCollectionChange(e.target.value as Collection)}
          style={inputStyle}
        >
          {COLLECTIONS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>

      <form onSubmit={submitPredicate} style={{ display: 'flex', gap: t.space1, alignItems: 'center' }}>
        <input aria-label="Field" value={field} onChange={(e) => setField(e.target.value)} style={inputStyle} placeholder="field" />
        <select aria-label="Operator" value={op} onChange={(e) => setOp(e.target.value as Operator)} style={inputStyle}>
          {FILTER_OPERATORS.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <input aria-label="Value" value={value} onChange={(e) => setValue(e.target.value)} style={inputStyle} placeholder="value" />
        <button type="submit" style={{ ...inputStyle, cursor: 'pointer' }}>
          Add filter
        </button>
      </form>

      <input
        aria-label="Search text"
        value={filters.text ?? ''}
        onChange={(e) => onFiltersChange(setText(filters, e.target.value))}
        style={{ ...inputStyle, minWidth: '10rem' }}
        placeholder="Search title…"
      />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: t.space1 }}>
        {filters.predicates.map((p, i) => (
          <span
            key={`${p.field}-${p.op}-${i}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: t.space1,
              background: t.bg,
              border: `1px solid ${t.border}`,
              borderRadius: t.radiusSm,
              padding: `${t.space1} ${t.space2}`,
              fontSize: t.fontXs,
            }}
          >
            {p.field} {p.op} {Array.isArray(p.value) ? p.value.join(',') : p.value}
            <button
              type="button"
              aria-label={`Remove filter ${p.field}`}
              onClick={() => onFiltersChange(removePredicate(filters, i))}
              style={{ background: 'transparent', border: 'none', color: t.textMuted, cursor: 'pointer' }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}
