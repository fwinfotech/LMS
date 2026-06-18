import { type FormEvent, useState } from 'react';

import { useSession } from '../lib/runtime-context';
import { button, input, theme } from '../theme';

const ROLES = ['guest', 'member', 'org_admin', 'org_owner', 'super_admin'];

/**
 * Dev sign-in: sets the principal headers (WebAuthn/SSO is deferred — PRD §11). Pre-filled with the
 * seeded demo workspace so the app is usable out of the box against a local sync-server.
 */
export function SignIn() {
  const signIn = useSession((s) => s.signIn);
  const [accountId, setAccountId] = useState('11111111-1111-1111-1111-111111111111');
  const [workspaceId, setWorkspaceId] = useState('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  const [role, setRole] = useState('org_owner');

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (accountId && workspaceId) signIn({ accountId, workspaceId, role });
  };

  const field = (label: string, value: string, set: (v: string) => void) => (
    <label style={{ display: 'block', marginBottom: 12 }}>
      <span style={{ display: 'block', color: theme.muted, fontSize: 12, marginBottom: 4 }}>{label}</span>
      <input style={{ ...input, width: '100%' }} value={value} onChange={(e) => set(e.target.value)} />
    </label>
  );

  return (
    <main style={{ minHeight: '100vh', background: theme.bg, color: theme.text, display: 'grid', placeItems: 'center' }}>
      <form
        onSubmit={onSubmit}
        style={{ background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 12, padding: 28, width: 360 }}
      >
        <h1 style={{ margin: '0 0 4px', fontSize: 22 }}>NovaFlow</h1>
        <p style={{ color: theme.muted, fontSize: 13, marginTop: 0 }}>Sign in to your workspace</p>
        {field('Account ID', accountId, setAccountId)}
        {field('Workspace ID', workspaceId, setWorkspaceId)}
        <label style={{ display: 'block', marginBottom: 16 }}>
          <span style={{ display: 'block', color: theme.muted, fontSize: 12, marginBottom: 4 }}>Role</span>
          <select style={{ ...input, width: '100%' }} value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" style={{ ...button, width: '100%' }}>
          Enter workspace
        </button>
      </form>
    </main>
  );
}
