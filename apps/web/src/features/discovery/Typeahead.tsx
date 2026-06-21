import { type CSSProperties, type ReactNode, useId, useState } from 'react';

import { useSuggest } from '../../lib/api-hooks';
import { useDebounced } from '../../lib/use-debounced';

const wrap: CSSProperties = { position: 'relative', minWidth: 240, flex: 1, maxWidth: 420 };

const inputWrap: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '0 12px',
  height: 40,
  borderRadius: 11,
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  color: 'var(--faint)',
};

const listStyle: CSSProperties = {
  position: 'absolute',
  top: 'calc(100% + 6px)',
  left: 0,
  right: 0,
  zIndex: 20,
  background: 'var(--surface)',
  border: '1px solid var(--border)',
  borderRadius: 11,
  boxShadow: 'var(--shadow)',
  padding: 4,
  margin: 0,
  listStyle: 'none',
  maxHeight: 280,
  overflowY: 'auto',
};

/**
 * 047 typeahead search box (FR-005). The keystroke value is controlled by the parent (it drives the
 * committed query); the suggestion list is debounced and fetched from `/v1/catalog/suggest` only above
 * the server's minimum-character floor. Picking a suggestion commits it as the active query.
 */
export const Typeahead = ({
  value,
  onChange,
  onSubmit,
  placeholder = 'Search courses…',
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (v: string) => void;
  placeholder?: string;
}): ReactNode => {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const debounced = useDebounced(value, 250);
  const { data, isFetching } = useSuggest(debounced);
  const suggestions = data?.suggestions ?? [];
  const showList = open && debounced.trim().length >= 2;

  const pick = (s: string): void => {
    onChange(s);
    onSubmit(s);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      if (active >= 0 && active < suggestions.length) {
        e.preventDefault();
        pick(suggestions[active] as string);
      } else {
        onSubmit(value);
        setOpen(false);
      }
      return;
    }
    if (!showList || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div style={wrap}>
      <div style={inputWrap}>
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3-3" />
        </svg>
        <input
          type="search"
          role="combobox"
          aria-expanded={showList && suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label="Search courses"
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKeyDown}
          style={{
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: 'var(--text)',
            fontSize: 13,
            fontFamily: 'var(--font-body)',
            width: '100%',
          }}
        />
      </div>

      {showList ? (
        <ul id={listId} role="listbox" aria-label="Suggestions" style={listStyle}>
          {suggestions.length === 0 ? (
            <li
              aria-disabled="true"
              style={{ padding: '8px 10px', color: 'var(--muted)', fontSize: 13 }}
            >
              {isFetching ? 'Searching…' : 'No suggestions'}
            </li>
          ) : (
            suggestions.map((s, i) => (
              <li
                key={s}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(s);
                }}
                onMouseEnter={() => setActive(i)}
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  cursor: 'pointer',
                  fontSize: 13,
                  color: 'var(--text)',
                  background: i === active ? 'var(--bg)' : 'transparent',
                }}
              >
                {s}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
};
