import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiClient, clearSession, useAuth } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { formatDateTime } from '../../lib/app-config';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AccountNav, SignInRequired } from '../../components/account-nav';

/**
 * T108 — DPDP rights surface (FR-041/FR-042): versioned terms history with
 * re-acceptance, data export (zero secrets, FR-043), and password-confirmed
 * erasure with the typed LAST_OWNER refusal for a sole Owner.
 */
export function PrivacyPage() {
  const { t, i18n } = useTranslation();
  const { signedIn } = useAuth();
  const queryClient = useQueryClient();
  const [erasePassword, setErasePassword] = useState('');

  const terms = useQuery({
    queryKey: ['me', 'terms'],
    enabled: signedIn,
    queryFn: async () => unwrap(await apiClient.GET('/me/terms')),
  });

  const reaccept = useMutation({
    mutationFn: async (termsVersion: string) =>
      unwrap(
        await apiClient.POST('/me/terms/accept', { body: { termsVersion } }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['me', 'terms'] }),
  });

  const exportData = useMutation({
    mutationFn: async () => unwrap(await apiClient.GET('/me/export')),
  });

  const erase = useMutation({
    mutationFn: async (password: string) =>
      unwrap(await apiClient.POST('/me/erasure', { body: { password } })),
    onSuccess: () => clearSession(),
  });

  if (erase.isSuccess) {
    return (
      <main>
        <h1>{t('account.privacy.title')}</h1>
        <p role="status">{t('account.privacy.erased')}</p>
      </main>
    );
  }

  if (!signedIn) return <SignInRequired />;

  const alreadyAcceptedCurrent =
    terms.isSuccess &&
    terms.data.accepted.some(
      (item) => item.termsVersion === terms.data.currentVersion,
    );

  return (
    <main>
      <AccountNav />
      <h1>{t('account.privacy.title')}</h1>

      <section aria-label={t('account.privacy.termsTitle')}>
        <h2>{t('account.privacy.termsTitle')}</h2>
        {terms.isPending ? <p>{t('common.loading')}</p> : null}
        <ApiErrorAlert error={terms.error} />
        {terms.isSuccess ? (
          <>
            <p>
              {t('account.privacy.termsCurrent', {
                version: terms.data.currentVersion,
              })}
            </p>
            {terms.data.accepted.length === 0 ? (
              <p>{t('account.privacy.termsNone')}</p>
            ) : (
              <ul>
                {terms.data.accepted.map((item) => (
                  <li key={`${item.termsVersion}-${item.acceptedAt}`}>
                    {t('account.privacy.termsAccepted', {
                      version: item.termsVersion,
                      date: formatDateTime(item.acceptedAt, i18n.language),
                    })}
                  </li>
                ))}
              </ul>
            )}
            {reaccept.isSuccess ? (
              <p role="status">{t('account.privacy.reaccepted')}</p>
            ) : null}
            <ApiErrorAlert error={reaccept.error} />
            {!alreadyAcceptedCurrent ? (
              <button
                type="button"
                disabled={reaccept.isPending}
                onClick={() => reaccept.mutate(terms.data.currentVersion)}
              >
                {t('account.privacy.reaccept')}
              </button>
            ) : null}
          </>
        ) : null}
      </section>

      <section aria-label={t('account.privacy.exportTitle')}>
        <h2>{t('account.privacy.exportTitle')}</h2>
        <ApiErrorAlert error={exportData.error} />
        {exportData.isSuccess ? (
          <>
            <p role="status">{t('account.privacy.exportReady')}</p>
            <pre aria-label={t('account.privacy.exportLabel')}>
              {JSON.stringify(exportData.data, null, 2)}
            </pre>
          </>
        ) : (
          <button
            type="button"
            disabled={exportData.isPending}
            onClick={() => exportData.mutate()}
          >
            {t('account.privacy.exportCta')}
          </button>
        )}
      </section>

      <section aria-label={t('account.privacy.erasureTitle')}>
        <h2>{t('account.privacy.erasureTitle')}</h2>
        <p>{t('account.privacy.erasureWarning')}</p>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            erase.mutate(erasePassword);
          }}
        >
          <label htmlFor="erase-password">
            {t('account.privacy.passwordLabel')}
          </label>
          <input
            id="erase-password"
            type="password"
            autoComplete="current-password"
            value={erasePassword}
            onChange={(event) => setErasePassword(event.target.value)}
          />
          <ApiErrorAlert error={erase.error} />
          <button type="submit" disabled={erase.isPending}>
            {t('account.privacy.erase')}
          </button>
        </form>
      </section>
    </main>
  );
}
