import { useMembers } from '../../hooks/use-admin';
import { theme } from '../../theme';
import { Empty, ErrorBanner, Loading } from '../status';

const cell: React.CSSProperties = { padding: '4px 8px', borderTop: `1px solid ${theme.border}` };

/** Members panel (057 US7, FR-037). Lists members + roles (reuses 041 routes). Errors → banner. */
export function MembersPanel() {
  const members = useMembers();
  return (
    <div style={{ padding: 16 }}>
      <h3 style={{ fontSize: 16, marginBottom: 12 }}>Members</h3>
      {members.isLoading && <Loading label="Loading members…" />}
      {members.error != null && <ErrorBanner error={members.error} />}
      {members.data && members.data.length === 0 && <Empty label="No members." />}
      {members.data && members.data.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ color: theme.muted, textAlign: 'left' }}>
              <th style={cell}>account</th>
              <th style={cell}>role</th>
            </tr>
          </thead>
          <tbody>
            {members.data.map((m) => (
              <tr key={m.accountId}>
                <td style={cell}>{m.accountId}</td>
                <td style={cell}>{m.role}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
