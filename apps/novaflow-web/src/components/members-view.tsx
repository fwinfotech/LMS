import { isApiError, type Member } from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { useClient, useSession } from '../lib/runtime-context';
import { button, input, theme } from '../theme';

const MANAGE_ROLES = ['org_admin', 'org_owner'];
const ASSIGNABLE = ['guest', 'member', 'org_admin', 'org_owner'];

/**
 * Members surface (041, US4). Lists members, changes roles, removes, and invites — every affordance
 * gated by the SERVER-resolved role (display-only on the client; the server enforces, FR-031). A
 * plain member sees a read-only/blocked view.
 */
export function MembersView() {
  const client = useClient();
  const queryClient = useQueryClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? '');
  const role = useSession((s) => s.auth?.role ?? 'guest');
  const canManage = MANAGE_ROLES.includes(role);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('member');
  const [error, setError] = useState<string | null>(null);
  const [lastInviteToken, setLastInviteToken] = useState<string | null>(null);

  const members = useQuery({
    queryKey: ['members', workspaceId],
    queryFn: () => client.listMembers(workspaceId),
    enabled: canManage && !!workspaceId,
  });

  const wrap = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await queryClient.invalidateQueries({ queryKey: ['members', workspaceId] });
    } catch (err) {
      setError(isApiError(err) ? `${err.code}: ${err.message}` : 'Action failed');
    }
  };

  const changeRole = useMutation({
    mutationFn: (vars: { accountId: string; role: string }) =>
      client.changeMemberRole(workspaceId, vars.accountId, vars.role),
  });
  const remove = useMutation({
    mutationFn: (accountId: string) => client.removeMember(workspaceId, accountId),
  });

  const onInvite = (e: FormEvent) => {
    e.preventDefault();
    void wrap(async () => {
      const inv = await client.inviteMember(workspaceId, inviteEmail, inviteRole);
      setLastInviteToken(inv.token);
      setInviteEmail('');
    });
  };

  if (!canManage) {
    return (
      <section style={{ padding: 24, color: theme.text }}>
        <h2>Members</h2>
        <p role="note" style={{ color: theme.muted }}>
          You need an admin role to manage members.
        </p>
      </section>
    );
  }

  return (
    <section style={{ padding: 24, color: theme.text }}>
      <h2>Members</h2>
      {error ? (
        <p role="alert" style={{ color: theme.danger, fontSize: 13 }}>
          {error}
        </p>
      ) : null}

      <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 24 }}>
        <thead>
          <tr style={{ textAlign: 'left', color: theme.muted, fontSize: 12 }}>
            <th style={{ padding: 8 }}>Account</th>
            <th style={{ padding: 8 }}>Role</th>
            <th style={{ padding: 8 }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {(members.data ?? []).map((m: Member) => (
            <tr key={m.accountId} style={{ borderTop: `1px solid ${theme.border}` }}>
              <td style={{ padding: 8, fontFamily: 'monospace', fontSize: 12 }}>{m.accountId.slice(0, 8)}…</td>
              <td style={{ padding: 8 }}>
                <select
                  aria-label={`Role for ${m.accountId}`}
                  value={m.role}
                  style={{ ...input }}
                  onChange={(ev) => void wrap(() => changeRole.mutateAsync({ accountId: m.accountId, role: ev.target.value }))}
                >
                  {ASSIGNABLE.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </td>
              <td style={{ padding: 8 }}>
                <button
                  type="button"
                  aria-label={`Remove ${m.accountId}`}
                  style={{ ...input, cursor: 'pointer' }}
                  onClick={() => void wrap(() => remove.mutateAsync(m.accountId))}
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <form onSubmit={onInvite} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          aria-label="Invite email"
          placeholder="email"
          style={{ ...input, width: 220 }}
          value={inviteEmail}
          onChange={(e) => setInviteEmail(e.target.value)}
        />
        <select aria-label="Invite role" value={inviteRole} style={{ ...input }} onChange={(e) => setInviteRole(e.target.value)}>
          {ASSIGNABLE.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <button type="submit" style={{ ...button }} disabled={!inviteEmail}>
          Invite
        </button>
      </form>
      {lastInviteToken ? (
        <p style={{ color: theme.muted, fontSize: 12, marginTop: 8 }}>
          Invite token (shown once): <code>{lastInviteToken}</code>
        </p>
      ) : null}
    </section>
  );
}
