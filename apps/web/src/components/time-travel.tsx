import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { useClient, useSession } from '../lib/runtime-context';
import { button, input, theme } from '../theme';
import { Empty, ErrorBanner, Loading } from './status';

const mono = { fontFamily: 'ui-monospace, monospace', fontSize: 12 } as const;

/**
 * Document time-travel: load a doc's version history and restore a past version. Restore appends a
 * NEW op (history stays intact, never destructive) — the UI of the backend TIME-TRAVEL invariant.
 * Rendering historical *content* needs the CRDT editor (deferred); this surfaces the version log
 * and the restore action against the real endpoints.
 */
export function TimeTravel() {
  const client = useClient();
  const ws = useSession((s) => s.auth?.workspaceId ?? null);
  const [docId, setDocId] = useState('');
  const [loaded, setLoaded] = useState('');
  const qc = useQueryClient();

  const history = useQuery({
    queryKey: ['history', ws, loaded],
    enabled: loaded !== '',
    queryFn: () => client.history(loaded),
  });

  const restore = useMutation({
    mutationFn: (version: number) => client.restore(loaded, version, 'web-restore'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['history', ws, loaded] }),
  });

  return (
    <div style={{ padding: 16, color: theme.text, maxWidth: 720 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          aria-label="Document id"
          style={{ ...input, ...mono, flex: 1 }}
          placeholder="document id"
          value={docId}
          onChange={(e) => setDocId(e.target.value)}
        />
        <button type="button" style={button} disabled={!docId} onClick={() => setLoaded(docId)}>
          Load history
        </button>
      </div>

      {loaded !== '' && history.isLoading && <Loading label="Loading history…" />}
      {history.error != null && <ErrorBanner error={history.error} />}
      {history.data && history.data.length === 0 && <Empty label="No history for this document." />}
      {history.data && history.data.length > 0 && (
        <table style={{ marginTop: 12, width: '100%', ...mono }}>
          <thead>
            <tr style={{ color: theme.muted, textAlign: 'left' }}>
              <th>version</th>
              <th>lamport</th>
              <th>client</th>
              <th>created</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {history.data.map((h) => (
              <tr key={h.serverSeq} style={{ borderTop: `1px solid ${theme.border}` }}>
                <td>{h.serverSeq}</td>
                <td>{h.lamport}</td>
                <td>{h.clientId}</td>
                <td>{h.created}</td>
                <td>
                  <button
                    type="button"
                    style={{ ...input, cursor: 'pointer', padding: '2px 8px' }}
                    disabled={restore.isPending}
                    onClick={() => restore.mutate(h.serverSeq)}
                  >
                    Restore
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {restore.error != null && <ErrorBanner error={restore.error} />}
    </div>
  );
}
