import type { AuditFilters } from '@repo/novaflow-api-client';
import { useState } from 'react';

import { useAuditPage } from '../hooks/use-audit';
import { button, input, theme } from '../theme';
import { Empty, ErrorBanner, Loading } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;
const cell: React.CSSProperties = { padding: '4px 8px', borderTop: `1px solid ${theme.border}`, verticalAlign: 'top' };

/**
 * Audit viewer (042 US2, FR-013). Lists the workspace's ledger entries (actor, action, target,
 * timestamp, payload summary) with actor/action/target/time filters and cursor paging. On a request
 * error it renders a banner (reusing ErrorBanner) — never a blank screen (Art. IX). Changing a filter
 * resets paging and re-queries (the hook is keyed by filters).
 */
export function AuditViewer() {
  // Draft filter inputs vs the applied filters (applied on Search / Enter) so each keystroke does not
  // fire a query.
  const [draft, setDraft] = useState<AuditFilters>({});
  const [filters, setFilters] = useState<AuditFilters>({});
  const [cursor, setCursor] = useState<string | undefined>(undefined);

  const page = useAuditPage(filters, cursor);

  const applyFilters = (): void => {
    setCursor(undefined);
    setFilters(draft);
  };
  const setField = (k: keyof AuditFilters, v: string): void =>
    setDraft((d) => ({ ...d, [k]: v === '' ? undefined : v }));

  return (
    <div style={{ padding: 16, color: theme.text, maxWidth: 1100 }}>
      <h2 style={{ fontSize: 18, marginBottom: 12 }}>Audit ledger</h2>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <input aria-label="Filter by actor" style={{ ...input }} placeholder="actor" value={draft.actor ?? ''} onChange={(e) => setField('actor', e.target.value)} />
        <input aria-label="Filter by action" style={{ ...input }} placeholder="action" value={draft.action ?? ''} onChange={(e) => setField('action', e.target.value)} />
        <input aria-label="Filter by target" style={{ ...input }} placeholder="target" value={draft.target ?? ''} onChange={(e) => setField('target', e.target.value)} />
        <input aria-label="From timestamp" style={{ ...input }} placeholder="from (ISO)" value={draft.from ?? ''} onChange={(e) => setField('from', e.target.value)} />
        <input aria-label="To timestamp" style={{ ...input }} placeholder="to (ISO)" value={draft.to ?? ''} onChange={(e) => setField('to', e.target.value)} />
        <button type="button" style={button} onClick={applyFilters}>
          Search
        </button>
      </div>

      {page.isLoading && <Loading label="Loading ledger…" />}
      {page.error != null && <ErrorBanner error={page.error} />}
      {page.data && page.data.entries.length === 0 && <Empty label="No audit entries." />}

      {page.data && page.data.entries.length > 0 && (
        <>
          <table style={{ width: '100%', ...mono, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ color: theme.muted, textAlign: 'left' }}>
                <th style={cell}>seq</th>
                <th style={cell}>actor</th>
                <th style={cell}>action</th>
                <th style={cell}>target</th>
                <th style={cell}>when</th>
                <th style={cell}>summary</th>
              </tr>
            </thead>
            <tbody>
              {page.data.entries.map((e) => (
                <tr key={e.seq}>
                  <td style={cell}>{e.seq}</td>
                  <td style={cell}>{e.actorId ?? '—'}</td>
                  <td style={cell}>{e.action}</td>
                  <td style={cell}>{e.target ?? '—'}</td>
                  <td style={cell}>{e.created}</td>
                  <td style={cell}>{JSON.stringify(e.payload)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button
              type="button"
              style={button}
              disabled={page.data.nextCursor === null}
              onClick={() => page.data && page.data.nextCursor !== null && setCursor(page.data.nextCursor)}
            >
              Next page
            </button>
            {cursor !== undefined && (
              <button type="button" style={{ ...input, cursor: 'pointer' }} onClick={() => setCursor(undefined)}>
                First page
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
