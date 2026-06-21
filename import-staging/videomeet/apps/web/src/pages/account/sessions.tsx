import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiClient, useAuth } from '../../hooks/use-auth';
import { unwrap, unwrapVoid } from '../../lib/api-error';
import { formatDateTime } from '../../lib/app-config';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AccountNav, SignInRequired } from '../../components/account-nav';

/**
 * T094 — active session list with current-session marker, revoke-one and
 * revoke-all-others (FR-005). No token material is ever displayed (FR-043).
 */
export function SessionsPage() {
  const { t, i18n } = useTranslation();
  const { signedIn } = useAuth();
  const queryClient = useQueryClient();

  const sessions = useQuery({
    queryKey: ['me', 'sessions'],
    enabled: signedIn,
    queryFn: async () => unwrap(await apiClient.GET('/me/sessions')),
  });

  const revokeOne = useMutation({
    mutationFn: async (sessionId: string) => {
      unwrapVoid(
        await apiClient.DELETE('/me/sessions/{sessionId}', {
          params: { path: { sessionId } },
        }),
      );
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['me', 'sessions'] }),
  });

  const revokeOthers = useMutation({
    mutationFn: async () => {
      unwrapVoid(await apiClient.DELETE('/me/sessions'));
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['me', 'sessions'] }),
  });

  if (!signedIn) return <SignInRequired />;

  return (
    <main>
      <AccountNav />
      <h1>{t('account.sessions.title')}</h1>
      {sessions.isPending ? <p>{t('common.loading')}</p> : null}
      <ApiErrorAlert error={sessions.error} />
      <ApiErrorAlert error={revokeOne.error} />
      <ApiErrorAlert error={revokeOthers.error} />
      {revokeOne.isSuccess ? (
        <p role="status">{t('account.sessions.revoked')}</p>
      ) : null}
      {revokeOthers.isSuccess ? (
        <p role="status">{t('account.sessions.revokedAll')}</p>
      ) : null}
      {sessions.isSuccess ? (
        <>
          <ul>
            {sessions.data.items.map((item) => (
              <li key={item.id}>
                <span>
                  {t('account.sessions.device')}:{' '}
                  {item.userAgent ?? t('account.sessions.unknownDevice')}
                </span>{' '}
                <span>
                  {t('account.sessions.created')}:{' '}
                  {formatDateTime(item.createdAt, i18n.language)}
                </span>{' '}
                <span>
                  {t('account.sessions.lastUsed')}:{' '}
                  {formatDateTime(item.lastUsedAt, i18n.language)}
                </span>{' '}
                {item.current ? (
                  <strong>{t('account.sessions.currentBadge')}</strong>
                ) : (
                  <button
                    type="button"
                    disabled={revokeOne.isPending}
                    onClick={() => revokeOne.mutate(item.id)}
                  >
                    {t('account.sessions.revoke')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={revokeOthers.isPending}
            onClick={() => revokeOthers.mutate()}
          >
            {t('account.sessions.revokeAll')}
          </button>
        </>
      ) : null}
    </main>
  );
}
