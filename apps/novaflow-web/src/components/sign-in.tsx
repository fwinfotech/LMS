import { isApiError } from '@repo/novaflow-api-client';
import { type FormEvent, useState } from 'react';

import { useRuntime } from '../lib/runtime-context';
import { performLogin } from '../store/session';
import { button, input, theme } from '../theme';

/**
 * Real sign-in (041, US1): an email + secret form. There are NO role/account/workspace pickers — the
 * server is the sole authority on identity and role (FR-030). The role is resolved from the server
 * (`/v1/auth/me`) after the session is established, never chosen by the user.
 *
 * A workspace id is still required to select the ACTIVE workspace (a selector, not identity); the
 * server requires a membership there or the session resolves no principal.
 */
export function SignIn() {
  const runtime = useRuntime();
  const [email, setEmail] = useState('');
  const [secret, setSecret] = useState('');
  const [workspaceId, setWorkspaceId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email || !secret || !workspaceId) {
      setError('Email, secret, and workspace are required.');
      return;
    }
    setBusy(true);
    try {
      await performLogin(runtime.client, runtime.sessionStore, email, secret, workspaceId);
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Sign-in failed. Check your credentials.');
      runtime.sessionStore.getState().signOut();
    } finally {
      setBusy(false);
    }
  };

  const field = (
    label: string,
    value: string,
    set: (v: string) => void,
    type = 'text',
    name?: string,
  ) => (
    <label style={{ display: 'block', marginBottom: 12 }}>
      <span style={{ display: 'block', color: theme.muted, fontSize: 12, marginBottom: 4 }}>{label}</span>
      <input
        style={{ ...input, width: '100%' }}
        type={type}
        name={name}
        value={value}
        onChange={(ev) => set(ev.target.value)}
      />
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
        {field('Email', email, setEmail, 'email', 'email')}
        {field('Secret', secret, setSecret, 'password', 'secret')}
        {field('Workspace ID', workspaceId, setWorkspaceId, 'text', 'workspace')}
        {error ? (
          <p role="alert" style={{ color: theme.danger, fontSize: 13, margin: '0 0 12px' }}>
            {error}
          </p>
        ) : null}
        <button type="submit" disabled={busy} style={{ ...button, width: '100%' }}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}
