import { useIntl } from 'react-intl';

import { useConflicts, useResolveConflict } from '../hooks/use-conflicts';
import { card, theme } from '../theme';
import { EmptyState } from '../ui';
import { ErrorBanner, Loading } from './status';

/**
 * Presentational Conflict Card, mirroring `@novaflow/conflicts` ConflictCard (kept as a local type so
 * the browser bundle doesn't pull the pg-backed conflicts package). {@link ConflictInbox} now feeds it
 * REAL, durable data from `GET /v1/conflicts` via the `use-conflicts` hook; the card renders + resolves
 * and the inbox renders an honest empty state or an ErrorBanner (never blank-screens, Art. IX).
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

/**
 * Live inbox route. Lists the workspace's OPEN conflict cards from `GET /v1/conflicts` and resolves
 * them through `POST /v1/conflicts/:id/resolve`. Loading shows a spinner; an empty inbox shows an
 * honest empty state (the former honest-stub becomes an honest empty); a list error shows an
 * ErrorBanner — the screen never goes blank (Art. IX / FR-010).
 */
export function ConflictInbox() {
  const intl = useIntl();
  const { data: cards, isLoading, isError, error } = useConflicts('open');
  const resolve = useResolveConflict();

  if (isLoading) return <Loading />;
  if (isError) return <ErrorBanner error={error} />;

  const list = cards ?? [];
  if (list.length === 0) {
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

  return (
    <div style={{ padding: 16, display: 'grid', gap: 12 }}>
      {resolve.isError && <ErrorBanner error={resolve.error} />}
      {list.map((c) => (
        <ConflictCard
          key={c.id}
          data={{
            id: c.id,
            nodeId: c.nodeId,
            field: c.field,
            owner: c.owner,
            status: c.status,
            candidates: c.candidates.map((cand) => ({
              value: cand.value,
              author: cand.author,
              device: cand.device,
              at: cand.at,
            })),
          }}
          onResolve={(choice) => resolve.mutate({ id: c.id, choice })}
        />
      ))}
    </div>
  );
}
