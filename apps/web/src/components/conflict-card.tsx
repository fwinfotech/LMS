import { useIntl } from 'react-intl';

import { card, theme } from '../theme';
import { EmptyState } from '../ui';

/**
 * Presentational Conflict Card, mirroring `@novaflow/conflicts` ConflictCard (kept as a local type so
 * the browser bundle doesn't pull the pg-backed conflicts package). The live inbox needs a backend
 * conflict-inbox endpoint, which isn't wired yet (see the morning report) — so {@link ConflictInbox}
 * shows an honest empty/deferred state, while this card renders + resolves in isolation and is tested.
 */
export interface ConflictCandidate {
  value: unknown;
  author: string;
  device: string;
  at: string;
}

export interface ConflictCardData {
  id: string;
  nodeId: string;
  field: string;
  candidates: ConflictCandidate[];
  owner: string;
  status: 'open' | 'resolved';
}

export type ResolveChoice = 'mine' | 'theirs' | 'merge';

export function ConflictCard({
  data,
  onResolve,
}: {
  data: ConflictCardData;
  onResolve: (choice: ResolveChoice, candidate: ConflictCandidate) => void;
}) {
  const resolved = data.status === 'resolved';
  return (
    <article style={{ ...card, opacity: resolved ? 0.5 : 1 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
        <strong style={{ fontSize: 13 }}>
          {data.field} <span style={{ color: theme.muted, fontWeight: 400 }}>on {data.nodeId.slice(0, 8)}…</span>
        </strong>
        <span style={{ color: theme.muted, fontSize: 11 }}>owner: {data.owner}</span>
      </header>
      <div style={{ display: 'grid', gap: 6 }}>
        {data.candidates.map((c, i) => (
          <div key={`${c.author}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 13 }}>
              <code>{JSON.stringify(c.value)}</code>{' '}
              <span style={{ color: theme.muted, fontSize: 11 }}>— {c.author}</span>
            </span>
            {!resolved && (
              <button
                type="button"
                style={{ background: theme.accent, color: theme.accentText, border: 'none', borderRadius: 5, padding: '3px 8px', cursor: 'pointer', fontSize: 11 }}
                onClick={() => onResolve(i === 0 ? 'mine' : 'theirs', c)}
              >
                Keep this
              </button>
            )}
          </div>
        ))}
      </div>
      {resolved && <div style={{ color: theme.muted, fontSize: 11, marginTop: 6 }}>resolved</div>}
    </article>
  );
}

/** Inbox route. Contextual empty state until the backend conflict-inbox endpoint exists. */
export function ConflictInbox() {
  const intl = useIntl();
  return (
    <div style={{ padding: 16 }}>
      <EmptyState
        kind="no-data"
        title={intl.formatMessage({ id: 'empty.conflicts.title' })}
        body={intl.formatMessage({ id: 'empty.conflicts.body' })}
      />
    </div>
  );
}
