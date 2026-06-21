import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { z } from '@repo/shared';
import {
  useActiveMembers,
  useDelegationList,
  useGrantDelegation,
  useRevokeDelegation,
} from '../../hooks/use-meetings';
import { apiErrorCode } from '../../lib/api-error';
import { formatDateTime } from '../../lib/app-config';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

const grantSchema = z.object({
  hostAccountId: z.string().min(1, { message: 'required' }),
  assistantAccountId: z.string().min(1, { message: 'required' }),
});

type GrantFormValues = z.infer<typeof grantSchema>;

/** Roles that can be the host of a meeting (delegation target). */
const HOST_CAPABLE = new Set(['OWNER', 'ADMIN', 'HOST']);

/**
 * T088 — scheduling-delegation administration (US8). Grant an Assistant a live
 * delegation to schedule for a host (host + assistant pickers honoring host-
 * capable roles), a filterable paginated list, and revoke with confirm. The
 * grant is privileged (MFA-gated) — a 403 MFA_ENROLLMENT_REQUIRED renders as an
 * enrollment prompt; PERMISSION_DENIED / 409 (already revoked) / 404 (member
 * not found) are typed states. Authorization is always server-side.
 */
export function DelegationsPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const [confirmingRevoke, setConfirmingRevoke] = useState<string | null>(null);

  const members = useActiveMembers(org?.orgId ?? null);
  const list = useDelegationList(org?.orgId ?? null, {});
  const grant = useGrantDelegation(org?.orgId ?? null);
  const revoke = useRevokeDelegation(org?.orgId ?? null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<GrantFormValues>({
    resolver: zodResolver(grantSchema),
    defaultValues: { hostAccountId: '', assistantAccountId: '' },
  });

  if (org === null) return <SignInGate />;

  const memberItems = members.data?.pages.flatMap((page) => page.items) ?? [];
  const hosts = memberItems.filter((member) => HOST_CAPABLE.has(member.role));
  const assistants = memberItems.filter(
    (member) => member.role === 'ASSISTANT',
  );
  const nameOf = (accountId: string): string =>
    memberItems.find((member) => member.accountId === accountId)?.displayName ??
    accountId;

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const mfaGateHit =
    apiErrorCode(grant.error) === 'MFA_ENROLLMENT_REQUIRED';

  return (
    <main>
      <AdminNav />
      <h1>{t('delegations.title')}</h1>

      <section aria-label={t('delegations.createTitle')}>
        <h2>{t('delegations.createTitle')}</h2>
        {grant.isSuccess ? (
          <p role="status">{t('delegations.granted')}</p>
        ) : null}
        <form
          noValidate
          onSubmit={handleSubmit((values) => {
            grant.mutate(values, { onSuccess: () => reset() });
          })}
        >
          <div>
            <label htmlFor="delegation-host">{t('delegations.host')}</label>
            <select
              id="delegation-host"
              aria-invalid={errors.hostAccountId !== undefined}
              aria-describedby="delegation-host-error"
              {...register('hostAccountId')}
            >
              <option value="">{t('delegations.choose')}</option>
              {hosts.map((member) => (
                <option key={member.accountId} value={member.accountId}>
                  {member.displayName} ({t(`roles.${member.role}`)})
                </option>
              ))}
            </select>
            <FieldError
              id="delegation-host-error"
              message={errors.hostAccountId?.message}
            />
          </div>
          <div>
            <label htmlFor="delegation-assistant">
              {t('delegations.assistant')}
            </label>
            <select
              id="delegation-assistant"
              aria-invalid={errors.assistantAccountId !== undefined}
              aria-describedby="delegation-assistant-error"
              {...register('assistantAccountId')}
            >
              <option value="">{t('delegations.choose')}</option>
              {assistants.map((member) => (
                <option key={member.accountId} value={member.accountId}>
                  {member.displayName}
                </option>
              ))}
            </select>
            <FieldError
              id="delegation-assistant-error"
              message={errors.assistantAccountId?.message}
            />
          </div>
          <ApiErrorAlert error={grant.error} />
          {mfaGateHit ? <p>{t('delegations.mfaPrompt')}</p> : null}
          <button type="submit" disabled={isSubmitting || grant.isPending}>
            {t('delegations.grant')}
          </button>
        </form>
      </section>

      <section aria-label={t('delegations.listTitle')}>
        <h2>{t('delegations.listTitle')}</h2>
        {list.isPending ? <p>{t('common.loading')}</p> : null}
        <ApiErrorAlert error={list.error} />
        <ApiErrorAlert error={revoke.error} />
        {revoke.isSuccess ? (
          <p role="status">{t('delegations.revoked')}</p>
        ) : null}
        {list.isSuccess && items.length === 0 ? (
          <p>{t('delegations.empty')}</p>
        ) : null}

        {items.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th scope="col">{t('delegations.host')}</th>
                <th scope="col">{t('delegations.assistant')}</th>
                <th scope="col">{t('delegations.granted_at')}</th>
                <th scope="col">{t('delegations.statusCol')}</th>
                <th scope="col">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((delegation) => (
                <tr key={delegation.id}>
                  <td>{nameOf(delegation.hostAccountId)}</td>
                  <td>{nameOf(delegation.assistantAccountId)}</td>
                  <td>{formatDateTime(delegation.createdAt, i18n.language)}</td>
                  <td>
                    {delegation.revokedAt !== null
                      ? t('delegations.statusRevoked')
                      : t('delegations.statusActive')}
                  </td>
                  <td>
                    {delegation.revokedAt === null ? (
                      confirmingRevoke === delegation.id ? (
                        <>
                          <button
                            type="button"
                            disabled={revoke.isPending}
                            onClick={() =>
                              revoke.mutate(delegation.id, {
                                onSuccess: () => setConfirmingRevoke(null),
                              })
                            }
                          >
                            {t('delegations.confirmRevoke')}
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
                          onClick={() => setConfirmingRevoke(delegation.id)}
                        >
                          {t('delegations.revoke')}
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
