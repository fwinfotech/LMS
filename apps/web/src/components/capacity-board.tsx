import { buildCapacity, type CapacitySort } from '@novaflow/view-blocks';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { useClient, useSession } from '../lib/runtime-context';
import { theme } from '../theme';
import { ErrorBanner, Loading } from './status';

/**
 * Workload / capacity board (046 US3). Per-person summed estimate + item count fetched from the
 * server roll-up; the sortable view model (and relative-load bars) come from the shared `view-blocks`
 * `buildCapacity` selector. Thin presentation; sorting toggled client-side. Banner on error.
 */
export function CapacityBoard({ team }: { team?: string }) {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const [sort, setSort] = useState<CapacitySort>('total');
  const { data, isLoading, error } = useQuery({
    queryKey: ['workload', workspaceId, team ?? null],
    enabled: workspaceId !== null,
    queryFn: () => client.workload(team ? { team } : undefined),
  });

  if (isLoading) return <Loading label="Loading workload…" />;
  if (error) return <ErrorBanner error={error} />;
  if (!data) return <Loading label="Loading workload…" />;

  const view = buildCapacity(data.rows, sort);

  return (
    <div style={{ color: theme.text, padding: 16 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        {(['total', 'count', 'group'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSort(s)}
            style={{
              background: sort === s ? theme.accent : theme.panel,
              color: theme.text,
              border: `1px solid ${theme.border}`,
              borderRadius: 6,
              padding: '4px 10px',
              cursor: 'pointer',
            }}
          >
            {s}
          </button>
        ))}
      </div>
      {view.rows.length === 0 ? (
        <div style={{ color: theme.muted, fontSize: 12 }}>No people to report.</div>
      ) : (
        view.rows.map((row) => (
          <div key={row.groupId} style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span>{row.groupId}</span>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                {row.totalEstimate} ({row.itemCount})
              </span>
            </div>
            <div style={{ height: 8, background: theme.border, borderRadius: 4, marginTop: 4, overflow: 'hidden' }}>
              <div style={{ width: `${row.loadPercent}%`, height: '100%', background: theme.accent }} />
            </div>
          </div>
        ))
      )}
    </div>
  );
}
