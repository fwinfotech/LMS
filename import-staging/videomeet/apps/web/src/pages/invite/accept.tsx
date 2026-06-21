import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { apiClient, getSession, setSession, useAuth } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { formatDateTime } from '../../lib/app-config';
import { ApiErrorAlert } from '../../components/api-error-alert';

/**
 * T043 — invitation preview + acceptance (US1-AS3/AS5/AS6). The preview is
 * public; acceptance requires the signed-in invited account. Expired /
 * revoked / email-mismatch / already-in-organization all render as typed
 * envelope states.
 */
export function InviteAcceptPage() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token');
  const { signedIn } = useAuth();

  const preview = useQuery({
    queryKey: ['invitation-preview', token],
    enabled: token !== null && token !== '',
    queryFn: async () =>
      unwrap(
        await apiClient.GET('/invitations/{token}', {
          params: { path: { token: token ?? '' } },
        }),
      ),
  });

  const accept = useMutation({
    mutationFn: async (inviteToken: string) =>
      unwrap(
        await apiClient.POST('/invitations/{token}/accept', {
          params: { path: { token: inviteToken } },
        }),
      ),
    onSuccess: (data) => {
      const current = getSession();
      if (current !== null) {
        setSession({
          ...current,
          membership: {
            organizationId: data.organization.id,
            role: data.membership.role,
          },
        });
      }
    },
  });

  if (token === null || token === '') {
    return (
      <main>
        <h1>{t('invite.accept.title')}</h1>
        <p role="alert">{t('invite.accept.tokenMissing')}</p>
      </main>
    );
  }

  if (accept.isSuccess) {
    return (
      <main>
        <h1>{t('invite.accept.title')}</h1>
        <p role="status">
          {t('invite.accept.success', {
            org: accept.data.organization.name,
            role: t(`roles.${accept.data.membership.role}`),
          })}
        </p>
        <Link to="/">{t('common.homeLink')}</Link>
      </main>
    );
  }

  return (
    <main>
      <h1>{t('invite.accept.title')}</h1>
      {preview.isPending ? <p>{t('common.loading')}</p> : null}
      <ApiErrorAlert error={preview.error} />
      {preview.isSuccess ? (
        <>
          <dl>
            <dt>{t('invite.accept.orgLabel')}</dt>
            <dd>{preview.data.organizationName}</dd>
            <dt>{t('invite.accept.roleLabel')}</dt>
            <dd>{t(`roles.${preview.data.role}`)}</dd>
            <dt>{t('invite.accept.emailLabel')}</dt>
            <dd>{preview.data.email}</dd>
            <dt>{t('invite.accept.expiresLabel')}</dt>
            <dd>{formatDateTime(preview.data.expiresAt, i18n.language)}</dd>
          </dl>
          <ApiErrorAlert error={accept.error} />
          {signedIn ? (
            <button
              type="button"
              disabled={accept.isPending}
              onClick={() => accept.mutate(token)}
            >
              {t('invite.accept.accept')}
            </button>
          ) : (
            <>
              <p role="status">{t('invite.accept.signinFirst')}</p>
              <p>
                <Link to="/auth/signin">{t('invite.accept.signinLink')}</Link>{' '}
                <Link to="/auth/signup">{t('invite.accept.signupLink')}</Link>
              </p>
            </>
          )}
        </>
      ) : null}
    </main>
  );
}
