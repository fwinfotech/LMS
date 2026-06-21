import { buildConnectionStatus } from '@novaflow/view-blocks';
import { useState } from 'react';

import {
  useRotateScimToken,
  useScimConnections,
  useSsoConnections,
  useToggleSsoEnforced,
} from '../../hooks/use-admin';
import { button, theme } from '../../theme';
import { Empty, ErrorBanner, Loading } from '../status';

const cell: React.CSSProperties = { padding: '4px 8px', borderTop: `1px solid ${theme.border}` };

/**
 * Identity panel (057 US7, FR-039). SSO/SCIM connection status, SSO enforcement toggle, SCIM token
 * rotation (the new token is shown ONCE). Secrets are never displayed. Errors → banner (Art. IX).
 */
export function IdentityPanel() {
  const sso = useSsoConnections();
  const scim = useScimConnections();
  const rotate = useRotateScimToken();
  const toggle = useToggleSsoEnforced();
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);

  return (
    <div style={{ padding: 16 }}>
      <h3 style={{ fontSize: 16, marginBottom: 12 }}>SSO connections</h3>
      {sso.isLoading && <Loading label="Loading SSO…" />}
      {sso.error != null && <ErrorBanner error={sso.error} />}
      {toggle.error != null && <ErrorBanner error={toggle.error} />}
      {sso.data && sso.data.length === 0 && <Empty label="No SSO connections." />}
      {sso.data && sso.data.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, marginBottom: 24 }}>
          <thead>
            <tr style={{ color: theme.muted, textAlign: 'left' }}>
              <th style={cell}>slug</th>
              <th style={cell}>kind</th>
              <th style={cell}>status</th>
              <th style={cell}>enforced</th>
              <th style={cell} />
            </tr>
          </thead>
          <tbody>
            {sso.data.map((c) => {
              const status = buildConnectionStatus({ status: c.status, enforced: c.enforced });
              return (
                <tr key={c.id}>
                  <td style={cell}>{c.slug}</td>
                  <td style={cell}>{c.kind}</td>
                  <td style={cell}>{status.enabled ? 'enabled' : 'disabled'}</td>
                  <td style={cell}>{status.enforced ? 'yes' : 'no'}</td>
                  <td style={cell}>
                    <button type="button" style={button} disabled={toggle.isPending} onClick={() => toggle.mutate({ connId: c.id, enforced: !c.enforced })}>
                      {c.enforced ? 'Disable enforcement' : 'Enforce SSO'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h3 style={{ fontSize: 16, marginBottom: 12 }}>SCIM connections</h3>
      {scim.isLoading && <Loading label="Loading SCIM…" />}
      {scim.error != null && <ErrorBanner error={scim.error} />}
      {rotate.error != null && <ErrorBanner error={rotate.error} />}
      {rotatedToken && (
        <p role="status" style={{ color: theme.muted, fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>
          New SCIM token (shown once): {rotatedToken}
        </p>
      )}
      {scim.data && scim.data.length === 0 && <Empty label="No SCIM connections." />}
      {scim.data && scim.data.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ color: theme.muted, textAlign: 'left' }}>
              <th style={cell}>name</th>
              <th style={cell}>status</th>
              <th style={cell}>last sync</th>
              <th style={cell} />
            </tr>
          </thead>
          <tbody>
            {scim.data.map((c) => {
              const status = buildConnectionStatus({ status: c.status, lastSync: c.lastSync });
              return (
                <tr key={c.id}>
                  <td style={cell}>{c.name}</td>
                  <td style={cell}>{status.enabled ? 'enabled' : 'disabled'}</td>
                  <td style={cell}>{status.lastSyncLabel}</td>
                  <td style={cell}>
                    <button
                      type="button"
                      style={button}
                      disabled={rotate.isPending}
                      onClick={() => rotate.mutate(c.id, { onSuccess: (r) => setRotatedToken(r.token) })}
                    >
                      Rotate token
                    </button>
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
