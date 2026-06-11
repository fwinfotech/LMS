import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { z } from '@repo/shared';
import { useSignIn } from '../../hooks/use-auth';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';

const signinSchema = z.object({
  email: z.email({ message: 'invalid_email' }),
  password: z.string().min(1, { message: 'required' }),
});

type SignInFormValues = z.infer<typeof signinSchema>;

/**
 * T041 — sign-in (TokenPair path); MFA-enrolled accounts branch to the
 * challenge page (T078) carrying the 5-minute challenge token.
 */
export function SignInPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const signIn = useSignIn();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInFormValues>({
    resolver: zodResolver(signinSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    const result = await signIn.mutateAsync(values).catch(() => null);
    if (result === null) return;
    if (result.status === 'mfa_required') {
      await navigate('/auth/mfa-challenge', {
        state: { mfaToken: result.mfaToken },
      });
      return;
    }
    await navigate('/');
  });

  return (
    <main>
      <h1>{t('auth.signin.title')}</h1>
      <form noValidate onSubmit={onSubmit}>
        <div>
          <label htmlFor="signin-email">{t('auth.signin.email')}</label>
          <input
            id="signin-email"
            type="email"
            autoComplete="email"
            aria-invalid={errors.email !== undefined}
            aria-describedby="signin-email-error"
            {...register('email')}
          />
          <FieldError id="signin-email-error" message={errors.email?.message} />
        </div>
        <div>
          <label htmlFor="signin-password">{t('auth.signin.password')}</label>
          <input
            id="signin-password"
            type="password"
            autoComplete="current-password"
            aria-invalid={errors.password !== undefined}
            aria-describedby="signin-password-error"
            {...register('password')}
          />
          <FieldError
            id="signin-password-error"
            message={errors.password?.message}
          />
        </div>
        <ApiErrorAlert error={signIn.error} />
        <button type="submit" disabled={isSubmitting || signIn.isPending}>
          {t('auth.signin.submit')}
        </button>
      </form>
      <p>
        <Link to="/auth/forgot-password">{t('auth.signin.forgotLink')}</Link>
      </p>
      <p>
        {t('auth.signin.noAccount')}{' '}
        <Link to="/auth/signup">{t('auth.signin.signupLink')}</Link>
      </p>
    </main>
  );
}
