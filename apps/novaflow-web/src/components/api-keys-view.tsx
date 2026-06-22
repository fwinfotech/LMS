import { type ApiKey, isApiError } from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { useClient, useSession } from '../lib/runtime-context';
import { button, input, theme } from '../theme';

const MANAGE_ROLES = ['org_admin', 'org_owner'];
const SCOPE_OPTIONS = [
  'node:read',
  'node:create',
  'node:update',
  'node:delete',
  'edge:read',
  'edge:create',
];

/**
 * API-keys surface (041, US3). Create (secret shown ONCE), list (metadata only), revoke — gated by
 * the server-resolved role (FR-031). The plaintext secret is displayed exactly once on create and is
 * never available again (SC-005).
 */
export function ApiKeysView() {
  const client = useClient();
  const queryClient = useQueryClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? '');
  const role = useSession((s) => s.auth?.role ?? 'guest');
  const canManage = MANAGE_ROLES.includes(role);

  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['node:read']);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);

  const keys = useQuery({
    queryKey: ['api-keys', workspaceId],
    queryFn: () => client.listApiKeys(workspaceId),
    enabled: canManage && !!workspaceId,
  });

  const create = useMutation({
    mutationFn: () => client.createApiKey(workspaceId, name, 'member', scopes),
  });
  const revoke = useMutation({
    mutationFn: (keyId: string) => client.revokeApiKey(workspaceId, keyId),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['api-keys', workspaceId] });

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    create.mutate(undefined, {
      onSuccess: (key) => {
        setRevealed(key.secret ?? null);
        setName('');
        void refresh();
      },
      onError: (err) => setError(isApiError(err) ? `${err.code}: ${err.message}` : 'Create failed'),
    });
  };

  if (!canManage) {
    return (
      <section style={{ padding: 24, color: theme.text }}>
        <h2>API Keys</h2>
        <p role="note" style={{ color: theme.muted }}>
          You need an admin role to manage API keys.
        </p>
      </section>
    );
  }

  return (
    <section style={{ padding: 24, color: theme.text }}>
      <h2>API Keys</h2>
      {error ? (
        <p role="alert" style={{ color: theme.danger, fontSize: 13 }}>
          {error}
        </p>
      ) : null}

      {revealed ? (
        <div role="status" style={{ border: `1px solid ${theme.border}`, borderRadius: 8, padding: 12, marginBottom: 16 }}>
          <p style={{ margin: 0, fontSize: 12, color: theme.muted }}>Copy this secret now — it will not be shown again.</p>
          <code style={{ wordBreak: 'break-all' }}>{revealed}</code>
        </div>
      ) : null}

      <form onSubmit={onCreate} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 24, flexWrap: 'wrap' }}>
        <input
          aria-label="Key name"
          placeholder="key name"
          style={{ ...input, width: 200 }}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <select
          aria-label="Scopes"
          multiple
          value={scopes}
          style={{ ...input, minWidth: 160 }}
          onChange={(e) => setScopes([...e.target.selectedOptions].map((o) => o.value))}
        >
          {SCOPE_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button type="submit" style={{ ...button }} disabled={!name || scopes.length === 0}>
          Create key
        </button>
      </form>

      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', color: theme.muted, fontSize: 12 }}>
            <th style={{ padding: 8 }}>Name</th>
            <th style={{ padding: 8 }}>Prefix</th>
            <th style={{ padding: 8 }}>Scopes</th>
            <th style={{ padding: 8 }}>Status</th>
            <th style={{ padding: 8 }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {(keys.data ?? []).map((k: ApiKey) => (
            <tr key={k.id} style={{ borderTop: `1px solid ${theme.border}` }}>
              <td style={{ padding: 8 }}>{k.name}</td>
              <td style={{ padding: 8, fontFamily: 'monospace', fontSize: 12 }}>{k.prefix}</td>
              <td style={{ padding: 8, fontSize: 12 }}>{k.scopes.join(', ')}</td>
              <td style={{ padding: 8 }}>{k.revoked ? 'revoked' : 'active'}</td>
              <td style={{ padding: 8 }}>
                {!k.revoked ? (
                  <button
                    type="button"
                    aria-label={`Revoke ${k.name}`}
                    style={{ ...input, cursor: 'pointer' }}
                    onClick={() => revoke.mutate(k.id, { onSuccess: () => void refresh() })}
                  >
                    Revoke
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
