import { buildSessionRow } from '@novaflow/view-blocks';

import { useRevokeSession, useSessions } from '../../hooks/use-admin';
import { button, theme } from '../../theme';
import { Empty, ErrorBanner, Loading } from '../status';

const cell: React.CSSProperties = { padding: '4px 8px', borderTop: `1px solid ${theme.border}` };

/**
 * Sessions panel (057 US7, FR-038). Lists active sessions + revoke; a revoked session 401s on its next
 * request. Errors render a banner (never blank-screen, Art. IX).
 */
export function SessionsPanel() {
  const sessions = useSessions();
  const revoke = useRevokeSession();
  return (
    <div style={{ padding: 16 }}>
      <h3 style={{ fontSize: 16, marginBottom: 12 }}>Active sessions</h3>
      {sessions.isLoading && <Loading label="Loading sessions…" />}
      {sessions.error != null && <ErrorBanner error={sessions.error} />}
      {revoke.error != null && <ErrorBanner error={revoke.error} />}
      {sessions.data && sessions.data.length === 0 && <Empty label="No active sessions." />}
      {sessions.data && sessions.data.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ color: theme.muted, textAlign: 'left' }}>
              <th style={cell}>account</th>
              <th style={cell}>last seen</th>
              <th style={cell} />
            </tr>
          </thead>
          <tbody>
            {sessions.data.map((s) => {
              const row = buildSessionRow(s);
              return (
                <tr key={s.id}>
                  <td style={cell}>{row.accountId}</td>
                  <td style={cell}>{row.lastSeen}</td>
                  <td style={cell}>
                    {row.revocable && (
                      <button type="button" style={button} disabled={revoke.isPending} onClick={() => revoke.mutate(s.id)}>
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
