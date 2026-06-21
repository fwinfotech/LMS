import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { z } from '@repo/shared';
import { useMfaChallenge, useSignIn } from '../../hooks/use-auth';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';

const signinSchema = z.object({
  email: z.email({ message: 'invalid_email' }),
  password: z.string().min(1, { message: 'required' }),
});

type SignInFormValues = z.infer<typeof signinSchema>;

/**
 * T046 + T078 — the admin SPA's own sign-in surface (recorded decision 5),
 * including the inline MFA challenge step privileged actors will hit.
 */
export function AdminSignInPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const signIn = useSignIn();
  const challenge = useMfaChallenge();
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mode, setMode] = useState<'totp' | 'recovery'>('totp');
  const [code, setCode] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInFormValues>({
    resolver: zodResolver(signinSchema),
    defaultValues: { email: '', password: '' },
  });

  if (mfaToken !== null) {
    return (
      <main>
        <h1>{t('auth.signin.mfaTitle')}</h1>
        <p>{t('auth.signin.mfaIntro')}</p>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const input =
              mode === 'totp'
                ? { mfaToken, code: code.trim() }
                : { mfaToken, recoveryCode: code.trim() };
            challenge.mutate(input, {
              onSuccess: () => void navigate('/'),
            });
          }}
        >
          <label htmlFor="admin-mfa-code">
            {mode === 'totp'
              ? t('auth.signin.codeLabel')
              : t('auth.signin.recoveryLabel')}
          </label>
          <input
            id="admin-mfa-code"
            type="text"
            inputMode={mode === 'totp' ? 'numeric' : 'text'}
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <ApiErrorAlert error={challenge.error} />
          <button type="submit" disabled={challenge.isPending}>
            {t('auth.signin.verify')}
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
            ? t('auth.signin.useRecovery')
            : t('auth.signin.useTotp')}
        </button>
      </main>
    );
  }

  const onSubmit = handleSubmit(async (values) => {
    const result = await signIn.mutateAsync(values).catch(() => null);
    if (result === null) return;
    if (result.status === 'mfa_required') {
      setMfaToken(result.mfaToken);
      return;
    }
    await navigate('/');
  });

  return (
    <main>
      <h1>{t('auth.signin.title')}</h1>
      <form noValidate onSubmit={onSubmit}>
        <div>
          <label htmlFor="admin-signin-email">{t('auth.signin.email')}</label>
          <input
            id="admin-signin-email"
            type="email"
            autoComplete="email"
            aria-invalid={errors.email !== undefined}
            aria-describedby="admin-signin-email-error"
            {...register('email')}
          />
          <FieldError
            id="admin-signin-email-error"
            message={errors.email?.message}
          />
        </div>
        <div>
          <label htmlFor="admin-signin-password">
            {t('auth.signin.password')}
          </label>
          <input
            id="admin-signin-password"
            type="password"
            autoComplete="current-password"
            aria-invalid={errors.password !== undefined}
            aria-describedby="admin-signin-password-error"
            {...register('password')}
          />
          <FieldError
            id="admin-signin-password-error"
            message={errors.password?.message}
          />
        </div>
        <ApiErrorAlert error={signIn.error} />
        <button type="submit" disabled={isSubmitting || signIn.isPending}>
          {t('auth.signin.submit')}
        </button>
      </form>
    </main>
  );
}
