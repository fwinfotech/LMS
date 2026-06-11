import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiClient, getSession, setSession, useAuth } from '../../hooks/use-auth';
import { unwrap, unwrapVoid } from '../../lib/api-error';
import { ApiErrorAlert } from '../../components/api-error-alert';
import { AccountNav, SignInRequired } from '../../components/account-nav';

function setMfaEnabled(enabled: boolean): void {
  const current = getSession();
  if (current !== null) {
    setSession({
      ...current,
      account: { ...current.account, mfaEnabled: enabled },
    });
  }
}

/** Recovery codes are shown exactly once (US4-AS2) — with a copy prompt. */
function RecoveryCodes({ codes }: { codes: string[] }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const canCopy =
    typeof navigator !== 'undefined' && navigator.clipboard !== undefined;
  return (
    <section aria-label={t('account.mfa.recoveryTitle')}>
      <h2>{t('account.mfa.recoveryTitle')}</h2>
      <p role="status">{t('account.mfa.recoveryHint')}</p>
      <ul>
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      {canCopy ? (
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard
              .writeText(codes.join('\n'))
              .then(() => setCopied(true));
          }}
        >
          {copied ? t('common.copied') : t('common.copy')}
        </button>
      ) : null}
    </section>
  );
}

/**
 * T077 — MFA self-service (US4): TOTP enrollment (secret + otpauth URI shown
 * once), confirm, recovery-code regeneration, and voluntary disable with the
 * typed MFA_REQUIRED_FOR_ROLE state for Owners/Admins.
 */
export function MfaPage() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const [confirmCode, setConfirmCode] = useState('');
  const [regenerateCode, setRegenerateCode] = useState('');
  const [disableCode, setDisableCode] = useState('');

  const start = useMutation({
    mutationFn: async () =>
      unwrap(await apiClient.POST('/me/mfa/enrollment')),
  });

  const confirm = useMutation({
    mutationFn: async (code: string) =>
      unwrap(
        await apiClient.POST('/me/mfa/enrollment/confirm', {
          body: { code },
        }),
      ),
    onSuccess: () => setMfaEnabled(true),
  });

  const regenerate = useMutation({
    mutationFn: async (code: string) =>
      unwrap(
        await apiClient.POST('/me/mfa/recovery-codes/regenerate', {
          body: { code },
        }),
      ),
  });

  const disable = useMutation({
    mutationFn: async (code: string) => {
      unwrapVoid(await apiClient.DELETE('/me/mfa', { body: { code } }));
    },
    onSuccess: () => setMfaEnabled(false),
  });

  if (session === null) return <SignInRequired />;

  const enabled = session.account.mfaEnabled;

  return (
    <main>
      <AccountNav />
      <h1>{t('account.mfa.title')}</h1>
      <p role="status">
        {enabled
          ? t('account.mfa.statusEnabled')
          : t('account.mfa.statusDisabled')}
      </p>

      {!enabled && !start.isSuccess ? (
        <>
          <ApiErrorAlert error={start.error} />
          <button
            type="button"
            disabled={start.isPending}
            onClick={() => start.mutate()}
          >
            {t('account.mfa.start')}
          </button>
        </>
      ) : null}

      {!enabled && start.isSuccess && !confirm.isSuccess ? (
        <section aria-label={t('account.mfa.start')}>
          <p role="status">{t('account.mfa.shownOnce')}</p>
          <dl>
            <dt>{t('account.mfa.secretLabel')}</dt>
            <dd>
              <code>{start.data.secret}</code>
            </dd>
            <dt>{t('account.mfa.uriLabel')}</dt>
            <dd>
              <code>{start.data.otpauthUri}</code>
            </dd>
          </dl>
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              confirm.mutate(confirmCode.trim());
            }}
          >
            <label htmlFor="mfa-confirm-code">
              {t('account.mfa.codeLabel')}
            </label>
            <input
              id="mfa-confirm-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={confirmCode}
              onChange={(event) => setConfirmCode(event.target.value)}
            />
            <ApiErrorAlert error={confirm.error} />
            <button type="submit" disabled={confirm.isPending}>
              {t('account.mfa.confirm')}
            </button>
          </form>
        </section>
      ) : null}

      {confirm.isSuccess ? (
        <>
          <p role="status">{t('account.mfa.enrolled')}</p>
          <RecoveryCodes codes={confirm.data.recoveryCodes} />
        </>
      ) : null}

      {enabled && !confirm.isSuccess ? (
        <>
          <section aria-label={t('account.mfa.regenerate')}>
            <h2>{t('account.mfa.recoveryTitle')}</h2>
            {regenerate.isSuccess ? (
              <>
                <p role="status">{t('account.mfa.regenerated')}</p>
                <RecoveryCodes codes={regenerate.data.recoveryCodes} />
              </>
            ) : (
              <form
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  regenerate.mutate(regenerateCode.trim());
                }}
              >
                <label htmlFor="mfa-regenerate-code">
                  {t('account.mfa.regenerateCodeLabel')}
                </label>
                <input
                  id="mfa-regenerate-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={regenerateCode}
                  onChange={(event) => setRegenerateCode(event.target.value)}
                />
                <ApiErrorAlert error={regenerate.error} />
                <button type="submit" disabled={regenerate.isPending}>
                  {t('account.mfa.regenerate')}
                </button>
              </form>
            )}
          </section>
          <section aria-label={t('account.mfa.disable')}>
            <h2>{t('account.mfa.disable')}</h2>
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                disable.mutate(disableCode.trim());
              }}
            >
              <label htmlFor="mfa-disable-code">
                {t('account.mfa.codeLabel')}
              </label>
              <input
                id="mfa-disable-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={disableCode}
                onChange={(event) => setDisableCode(event.target.value)}
              />
              <ApiErrorAlert error={disable.error} />
              <button type="submit" disabled={disable.isPending}>
                {t('account.mfa.disable')}
              </button>
            </form>
          </section>
        </>
      ) : null}

      {disable.isSuccess ? (
        <p role="status">{t('account.mfa.disabled')}</p>
      ) : null}
    </main>
  );
}
