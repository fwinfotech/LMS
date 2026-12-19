import { Button, Card } from '@repo/ui-web';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuth } from '../lib/auth';

const field: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  borderRadius: 10,
  border: '1px solid var(--border, rgba(127,127,127,.3))',
  background: 'var(--bg)',
  color: 'var(--fg)',
  marginTop: 4,
};

/** Admin login (031). Admin endpoints are role-gated server-side; this obtains the session token. */
export const Login = (): ReactNode => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [orgId, setOrgId] = useState(
    localStorage.getItem('lumen.admin.org') ??
      (import.meta.env.VITE_DEFAULT_ORG_ID as string | undefined) ??
      '',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(orgId, email, password);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 380, margin: '8vh auto' }}>
      <Card>
        <h1 style={{ marginTop: 0, fontFamily: 'var(--font-display)' }}>Admin sign in</h1>
        <form onSubmit={(e) => void submit(e)}>
          <label
            style={{ display: 'block', marginBottom: 12, color: 'var(--muted)', fontSize: 13 }}
          >
            Organization
            <input
              style={field}
              value={orgId}
              onChange={(e) => setOrgId(e.target.value)}
              required
            />
          </label>
          <label
            style={{ display: 'block', marginBottom: 12, color: 'var(--muted)', fontSize: 13 }}
          >
            Email
            <input
              style={field}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label
            style={{ display: 'block', marginBottom: 16, color: 'var(--muted)', fontSize: 13 }}
          >
            Password
            <input
              style={field}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {error !== null && (
            <p role="alert" style={{ color: 'var(--danger, #d33)', fontSize: 13 }}>
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy} style={{ width: '100%' }}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      </Card>
    </div>
  );
};
