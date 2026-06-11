import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMfaChallenge } from '../../hooks/use-auth';
import { ApiErrorAlert } from '../../components/api-error-alert';

function readMfaToken(state: unknown): string | null {
  if (
    typeof state === 'object' &&
    state !== null &&
    'mfaToken' in state &&
    typeof (state as { mfaToken: unknown }).mfaToken === 'string'
  ) {
    return (state as { mfaToken: string }).mfaToken;
  }
  return null;
}

/**
 * T078 — second factor at sign-in (US4-AS3/AS4): a 6-digit TOTP code or one
 * unused recovery code completes the session. Invalid codes surface typed.
 */
export function MfaChallengePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const mfaToken = readMfaToken(location.state);
  const challenge = useMfaChallenge();
  const [mode, setMode] = useState<'totp' | 'recovery'>('totp');
  const [code, setCode] = useState('');

  if (mfaToken === null) {
    return (
      <main>
        <h1>{t('auth.mfaChallenge.title')}</h1>
        <p role="alert">{t('auth.mfaChallenge.tokenMissing')}</p>
        <Link to="/auth/signin">{t('auth.signin.title')}</Link>
      </main>
    );
  }

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input =
      mode === 'totp'
        ? { mfaToken, code: code.trim() }
        : { mfaToken, recoveryCode: code.trim() };
    challenge.mutate(input, {
      onSuccess: () => void navigate('/'),
    });
  };

  return (
    <main>
      <h1>{t('auth.mfaChallenge.title')}</h1>
      <p>{t('auth.mfaChallenge.intro')}</p>
      <form noValidate onSubmit={onSubmit}>
        <div>
          <label htmlFor="mfa-code">
            {mode === 'totp'
              ? t('auth.mfaChallenge.codeLabel')
              : t('auth.mfaChallenge.recoveryLabel')}
          </label>
          <input
            id="mfa-code"
            type="text"
            inputMode={mode === 'totp' ? 'numeric' : 'text'}
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </div>
        <ApiErrorAlert error={challenge.error} />
        <button type="submit" disabled={challenge.isPending}>
          {t('auth.mfaChallenge.submit')}
        </button>
      </form>
      <button
        type="button"
        onClick={() => {
          setMode(mode === 'totp' ? 'recovery' : 'totp');
          setCode('');
          challenge.reset();
        }}
      >
        {mode === 'totp'
          ? t('auth.mfaChallenge.useRecovery')
          : t('auth.mfaChallenge.useTotp')}
      </button>
    </main>
  );
}
