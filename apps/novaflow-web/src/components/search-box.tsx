import type { SearchHit } from '@repo/novaflow-api-client';
import { useState } from 'react';

import { useSearch } from '../hooks/use-search';
import { input, theme } from '../theme';
import { ErrorBanner } from './status';

export interface SearchBoxProps {
  /** Invoked with a hit's id when the user selects a result — the shell navigates the inspector by id. */
  onSelect: (id: string) => void;
  /** Test seam: 0 disables debounce so results appear synchronously. */
  debounceMs?: number;
}

/**
 * Always-available free-text search box (US2). Typing issues live searches via the shared `useSearch`
 * hook; results render ranked; clicking a result navigates to that node by id with no manual UUID
 * (FR-017/018). Clearing the box clears results (FR-019). An API error renders an inline banner and
 * never blank-screens (FR-020). The workspace-keyed hook purges results on workspace switch (FR-019).
 */
export function SearchBox({ onSelect, debounceMs }: SearchBoxProps) {
  const [term, setTerm] = useState('');
  const query = useSearch(term, debounceMs !== undefined ? { debounceMs } : {});
  const hits = query.data?.hits ?? [];
  const hasTerm = term.trim().length > 0;

  return (
    <div style={{ position: 'relative', width: 280 }}>
      <input
        aria-label="Search nodes"
        type="search"
        placeholder="Search…"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        style={{ ...input, width: '100%' }}
      />
      {hasTerm && (
        <div
          role="listbox"
          aria-label="Search results"
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            marginTop: 4,
            background: theme.panel,
            border: `1px solid ${theme.border}`,
            borderRadius: 8,
            zIndex: 20,
            maxHeight: 320,
            overflowY: 'auto',
          }}
        >
          {query.isError ? (
            <ErrorBanner error={query.error} />
          ) : hits.length === 0 ? (
            <div style={{ color: theme.muted, padding: 12, fontSize: 13 }}>
              {query.isFetching ? 'Searching…' : 'No matching nodes'}
            </div>
          ) : (
            hits.map((hit: SearchHit) => (
              <button
                key={hit.id}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => onSelect(hit.id)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: `1px solid ${theme.border}`,
                  color: theme.text,
                  padding: '8px 12px',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                <span style={{ color: theme.accent, fontSize: 11 }}>{hit.type}</span>{' '}
                <span>{hit.title}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
