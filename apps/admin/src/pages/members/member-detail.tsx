import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ORG_ROLES, roleHasPermission, type OrgRole } from '@repo/shared';
import { apiClient } from '../../hooks/use-auth';
import { unwrap, unwrapVoid } from '../../lib/api-error';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

function isPrivilegedRole(role: OrgRole): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

/**
 * T059 (+T079 MFA reset, +T095 forced password reset) — member management:
 * role editor honoring the FR-017 matrix (Admin cannot touch Owner/Admin),
 * revoke with confirm, typed 409 LAST_OWNER and 403 states; actions take
 * effect immediately server-side (FR-011/FR-016).
 */
export function MemberDetailPage() {
  const { t } = useTranslation();
  const { membershipId } = useParams<'membershipId'>();
  const org = useOrgContext();
  const queryClient = useQueryClient();
  const [selectedRole, setSelectedRole] = useState<OrgRole | null>(null);
  const [confirming, setConfirming] = useState<
    'revoke' | 'mfa-reset' | 'password-reset' | null
  >(null);

  const members = useQuery({
    queryKey: ['members', org?.orgId, 'directory'],
    enabled: org !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/members', {
          params: {
            path: { orgId: org?.orgId ?? '' },
            query: { limit: 100 },
          },
        }),
      ),
  });

  const changeRole = useMutation({
    mutationFn: async (role: OrgRole) =>
      unwrap(
        await apiClient.PATCH('/orgs/{orgId}/members/{membershipId}/role', {
          params: {
            path: {
              orgId: org?.orgId ?? '',
              membershipId: membershipId ?? '',
            },
          },
          body: { role },
        }),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ['members'] }),
  });

  const revoke = useMutation({
    mutationFn: async () => {
      unwrapVoid(
        await apiClient.DELETE('/orgs/{orgId}/members/{membershipId}', {
          params: {
            path: {
              orgId: org?.orgId ?? '',
              membershipId: membershipId ?? '',
            },
          },
        }),
      );
    },
    onSuccess: () => {
      setConfirming(null);
      void queryClient.invalidateQueries({ queryKey: ['members'] });
    },
  });

  const resetMfa = useMutation({
    mutationFn: async () => {
      unwrapVoid(
        await apiClient.POST(
          '/orgs/{orgId}/members/{membershipId}/mfa-reset',
          {
            params: {
              path: {
                orgId: org?.orgId ?? '',
                membershipId: membershipId ?? '',
              },
            },
          },
        ),
      );
    },
    onSuccess: () => {
      setConfirming(null);
      void queryClient.invalidateQueries({ queryKey: ['members'] });
    },
  });

  const forcePasswordReset = useMutation({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/members/{membershipId}/password-reset',
          {
            params: {
              path: {
                orgId: org?.orgId ?? '',
                membershipId: membershipId ?? '',
              },
            },
          },
        ),
      ),
    onSuccess: () => setConfirming(null),
  });

  if (org === null) return <SignInGate />;

  const member =
    members.data?.items.find((item) => item.id === membershipId) ?? null;

  if (members.isPending) {
    return (
      <main>
        <AdminNav />
        <h1>{t('memberDetail.title')}</h1>
        <p>{t('common.loading')}</p>
      </main>
    );
  }

  if (members.isError) {
    return (
      <main>
        <AdminNav />
        <h1>{t('memberDetail.title')}</h1>
        <ApiErrorAlert error={members.error} />
      </main>
    );
  }

  if (member === null) {
    return (
      <main>
        <AdminNav />
        <h1>{t('memberDetail.title')}</h1>
        <p role="alert">{t('memberDetail.notFound')}</p>
      </main>
    );
  }

  const targetIsPrivileged = isPrivilegedRole(member.role);
  const canEditThisRole =
    roleHasPermission(org.role, 'member:role:update') &&
    (!targetIsPrivileged ||
      roleHasPermission(org.role, 'member:role:update:privileged'));
  const assignableRoles = ORG_ROLES.filter((role) =>
    isPrivilegedRole(role)
      ? roleHasPermission(org.role, 'member:role:update:privileged')
      : true,
  );
  const canRevoke =
    roleHasPermission(org.role, 'member:revoke') &&
    (!targetIsPrivileged ||
      roleHasPermission(org.role, 'member:revoke:privileged'));
  const canResetMfa = roleHasPermission(org.role, 'member:mfa:reset');
  const canForceReset = roleHasPermission(
    org.role,
    'member:password:force-reset',
  );

  return (
    <main>
      <AdminNav />
      <h1>
        {t('memberDetail.title')}: {member.displayName}
      </h1>
      <p>
        {member.email} — {t(`roles.${member.role}`)} —{' '}
        {t(`members.status.${member.status}`)} —{' '}
        {member.mfaEnabled ? t('members.mfaBadge') : t('members.noMfaBadge')}
      </p>
      <p>
        <Link to={`/members/${member.id}/history`}>
          {t('memberDetail.historyLink')}
        </Link>
      </p>

      {canEditThisRole ? (
        <section aria-label={t('memberDetail.changeRole')}>
          <h2>{t('memberDetail.changeRole')}</h2>
          {changeRole.isSuccess ? (
            <p role="status">
              {t('memberDetail.roleChanged', {
                role: t(`roles.${changeRole.data.membership.role}`),
              })}
            </p>
          ) : null}
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              changeRole.mutate(selectedRole ?? member.role);
            }}
          >
            <label htmlFor="member-role">{t('memberDetail.role')}</label>
            <select
              id="member-role"
              value={selectedRole ?? member.role}
              onChange={(event) =>
                setSelectedRole(event.target.value as OrgRole)
              }
            >
              {assignableRoles.map((role) => (
                <option key={role} value={role}>
                  {t(`roles.${role}`)}
                </option>
              ))}
            </select>
            <ApiErrorAlert error={changeRole.error} />
            <button type="submit" disabled={changeRole.isPending}>
              {t('memberDetail.changeRole')}
            </button>
          </form>
        </section>
      ) : null}

      {canRevoke ? (
        <section aria-label={t('memberDetail.revoke')}>
          <h2>{t('memberDetail.revoke')}</h2>
          {revoke.isSuccess ? (
            <p role="status">{t('memberDetail.revoked')}</p>
          ) : null}
          <ApiErrorAlert error={revoke.error} />
          {confirming === 'revoke' ? (
            <>
              <button
                type="button"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate()}
              >
                {t('memberDetail.confirmRevoke')}
              </button>
              <button type="button" onClick={() => setConfirming(null)}>
                {t('common.cancel')}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirming('revoke')}>
              {t('memberDetail.revoke')}
            </button>
          )}
        </section>
      ) : null}

      {canResetMfa ? (
        <section aria-label={t('memberDetail.mfaReset')}>
          <h2>{t('memberDetail.mfaReset')}</h2>
          {resetMfa.isSuccess ? (
            <p role="status">{t('memberDetail.mfaResetDone')}</p>
          ) : null}
          <ApiErrorAlert error={resetMfa.error} />
          {confirming === 'mfa-reset' ? (
            <>
              <button
                type="button"
                disabled={resetMfa.isPending}
                onClick={() => resetMfa.mutate()}
              >
                {t('memberDetail.confirmMfaReset')}
              </button>
              <button type="button" onClick={() => setConfirming(null)}>
                {t('common.cancel')}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirming('mfa-reset')}>
              {t('memberDetail.mfaReset')}
            </button>
          )}
        </section>
      ) : null}

      {canForceReset ? (
        <section aria-label={t('memberDetail.passwordReset')}>
          <h2>{t('memberDetail.passwordReset')}</h2>
          {forcePasswordReset.isSuccess ? (
            <p role="status">{t('memberDetail.passwordResetDone')}</p>
          ) : null}
          <ApiErrorAlert error={forcePasswordReset.error} />
          {confirming === 'password-reset' ? (
            <>
              <button
                type="button"
                disabled={forcePasswordReset.isPending}
                onClick={() => forcePasswordReset.mutate()}
              >
                {t('memberDetail.confirmPasswordReset')}
              </button>
              <button type="button" onClick={() => setConfirming(null)}>
                {t('common.cancel')}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming('password-reset')}
            >
              {t('memberDetail.passwordReset')}
            </button>
          )}
        </section>
      ) : null}
    </main>
  );
}
