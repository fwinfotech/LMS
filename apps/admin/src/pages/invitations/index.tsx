import { useState } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { ORG_ROLES, roleHasPermission, z, type OrgRole } from '@repo/shared';
import { apiClient } from '../../hooks/use-auth';
import { apiErrorCode, unwrap, unwrapVoid } from '../../lib/api-error';
import { formatDateTime } from '../../lib/app-config';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

const inviteSchema = z.object({
  email: z.email({ message: 'invalid_email' }),
  role: z.enum(ORG_ROLES),
});

type InviteFormValues = z.infer<typeof inviteSchema>;

type InvitationStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'EXPIRED'
  | 'REVOKED'
  | 'SUPERSEDED';

/** Roles the actor may grant via invitation (matrix-gated, UI-side only). */
function invitableRoles(actorRole: OrgRole): OrgRole[] {
  return ORG_ROLES.filter((role) =>
    role === 'OWNER' || role === 'ADMIN'
      ? roleHasPermission(actorRole, 'invitation:create:privileged')
      : roleHasPermission(actorRole, 'invitation:create'),
  );
}

/**
 * T047 — invitation administration (US1): create with a matrix-honoring
 * role picker (Admin cannot pick OWNER/ADMIN), status-filtered list with
 * cursor pagination, revoke with confirm; typed 403
 * (PERMISSION_DENIED / MFA_ENROLLMENT_REQUIRED) and 409 states.
 */
export function InvitationsPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<InvitationStatus | ''>('');
  const [confirmingRevoke, setConfirmingRevoke] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<InviteFormValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', role: 'PARTICIPANT' },
  });

  const list = useInfiniteQuery({
    queryKey: ['invitations', org?.orgId, statusFilter],
    enabled: org !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/invitations', {
          params: {
            path: { orgId: org?.orgId ?? '' },
            query: {
              ...(statusFilter === '' ? {} : { status: statusFilter }),
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const create = useMutation({
    mutationFn: async (values: InviteFormValues) =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/invitations', {
          params: { path: { orgId: org?.orgId ?? '' } },
          body: values,
        }),
      ),
    onSuccess: () => {
      reset();
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
    },
  });

  const revoke = useMutation({
    mutationFn: async (invitationId: string) => {
      unwrapVoid(
        await apiClient.DELETE('/orgs/{orgId}/invitations/{invitationId}', {
          params: { path: { orgId: org?.orgId ?? '', invitationId } },
        }),
      );
    },
    onSuccess: () => {
      setConfirmingRevoke(null);
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
    },
  });

  if (org === null) return <SignInGate />;

  const roles = invitableRoles(org.role);
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const mfaGateHit = apiErrorCode(create.error) === 'MFA_ENROLLMENT_REQUIRED';

  return (
    <main>
      <AdminNav />
      <h1>{t('invitations.title')}</h1>

      {roles.length > 0 ? (
        <section aria-label={t('invitations.createTitle')}>
          <h2>{t('invitations.createTitle')}</h2>
          {create.isSuccess ? (
            <p role="status">
              {t('invitations.created', {
                email: create.data.invitation.email,
              })}
            </p>
          ) : null}
          <form
            noValidate
            onSubmit={handleSubmit((values) => create.mutate(values))}
          >
            <div>
              <label htmlFor="invite-email">{t('invitations.email')}</label>
              <input
                id="invite-email"
                type="email"
                autoComplete="off"
                aria-invalid={errors.email !== undefined}
                aria-describedby="invite-email-error"
                {...register('email')}
              />
              <FieldError
                id="invite-email-error"
                message={errors.email?.message}
              />
            </div>
            <div>
              <label htmlFor="invite-role">{t('invitations.role')}</label>
              <select id="invite-role" {...register('role')}>
                {roles.map((role) => (
                  <option key={role} value={role}>
                    {t(`roles.${role}`)}
                  </option>
                ))}
              </select>
            </div>
            <ApiErrorAlert error={create.error} />
            {mfaGateHit ? <p>{t('invitations.mfaPrompt')}</p> : null}
            <button type="submit" disabled={isSubmitting || create.isPending}>
              {t('invitations.submit')}
            </button>
          </form>
        </section>
      ) : null}

      <section aria-label={t('invitations.listTitle')}>
        <h2>{t('invitations.listTitle')}</h2>
        <label htmlFor="invite-status-filter">
          {t('invitations.statusFilter')}
        </label>
        <select
          id="invite-status-filter"
          value={statusFilter}
          onChange={(event) =>
            setStatusFilter(event.target.value as InvitationStatus | '')
          }
        >
          <option value="">{t('invitations.statusAll')}</option>
          {(
            [
              'PENDING',
              'ACCEPTED',
              'EXPIRED',
              'REVOKED',
              'SUPERSEDED',
            ] as const
          ).map((status) => (
            <option key={status} value={status}>
              {t(`invitations.status.${status}`)}
            </option>
          ))}
        </select>

        {list.isPending ? <p>{t('common.loading')}</p> : null}
        <ApiErrorAlert error={list.error} />
        <ApiErrorAlert error={revoke.error} />
        {revoke.isSuccess ? (
          <p role="status">{t('invitations.revoked')}</p>
        ) : null}

        {list.isSuccess && items.length === 0 ? (
          <p>{t('invitations.empty')}</p>
        ) : null}
        {items.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th scope="col">{t('invitations.email')}</th>
                <th scope="col">{t('invitations.role')}</th>
                <th scope="col">{t('invitations.statusFilter')}</th>
                <th scope="col">{t('invitations.invitedBy')}</th>
                <th scope="col">{t('invitations.expires')}</th>
                <th scope="col">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((invitation) => (
                <tr key={invitation.id}>
                  <td>{invitation.email}</td>
                  <td>{t(`roles.${invitation.role}`)}</td>
                  <td>{t(`invitations.status.${invitation.status}`)}</td>
                  <td>{invitation.invitedBy.displayName}</td>
                  <td>{formatDateTime(invitation.expiresAt, i18n.language)}</td>
                  <td>
                    {invitation.status === 'PENDING' &&
                    roleHasPermission(org.role, 'invitation:revoke') ? (
                      confirmingRevoke === invitation.id ? (
                        <>
                          <button
                            type="button"
                            disabled={revoke.isPending}
                            onClick={() => revoke.mutate(invitation.id)}
                          >
                            {t('invitations.confirmRevoke')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingRevoke(null)}
                          >
                            {t('common.cancel')}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingRevoke(invitation.id)}
                        >
                          {t('invitations.revoke')}
                        </button>
                      )
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {list.hasNextPage ? (
          <button
            type="button"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {t('common.loadMore')}
          </button>
        ) : null}
      </section>
    </main>
  );
}
