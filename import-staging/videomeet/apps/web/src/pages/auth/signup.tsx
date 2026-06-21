import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { passwordPolicySchema, z } from '@repo/shared';
import { apiClient } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { TERMS_CURRENT_VERSION } from '../../lib/app-config';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';

const signupSchema = z.object({
  email: z.email({ message: 'invalid_email' }),
  displayName: z.string().min(1, { message: 'name_required' }),
  password: passwordPolicySchema,
  acceptTerms: z.boolean().refine((value) => value, {
    message: 'terms_required',
  }),
});

type SignupFormValues = z.infer<typeof signupSchema>;

/**
 * T040 — self-service sign-up (US1-AS1 entry point). Password rules come
 * from the shared policy schema so client and API can never drift; server
 * PASSWORD_POLICY_VIOLATION reasons (incl. `compromised`) render typed.
 */
export function SignupPage() {
  const { t } = useTranslation();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignupFormValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      email: '',
      displayName: '',
      password: '',
      acceptTerms: false,
    },
  });

  const signup = useMutation({
    mutationFn: async (values: SignupFormValues) =>
      unwrap(
        await apiClient.POST('/auth/signup', {
          body: {
            email: values.email,
            displayName: values.displayName,
            password: values.password,
            termsVersion: TERMS_CURRENT_VERSION,
          },
        }),
      ),
  });

  if (signup.isSuccess) {
    return (
      <main>
        <h1>{t('auth.signup.title')}</h1>
        <p role="status">{t('auth.signup.success')}</p>
        <Link to="/auth/signin">{t('auth.signup.signinLink')}</Link>
      </main>
    );
  }

  return (
    <main>
      <h1>{t('auth.signup.title')}</h1>
      <form
        noValidate
        onSubmit={handleSubmit((values) => signup.mutate(values))}
      >
        <div>
          <label htmlFor="signup-email">{t('auth.signup.email')}</label>
          <input
            id="signup-email"
            type="email"
            autoComplete="email"
            aria-invalid={errors.email !== undefined}
            aria-describedby="signup-email-error"
            {...register('email')}
          />
          <FieldError id="signup-email-error" message={errors.email?.message} />
        </div>
        <div>
          <label htmlFor="signup-name">{t('auth.signup.displayName')}</label>
          <input
            id="signup-name"
            type="text"
            autoComplete="name"
            aria-invalid={errors.displayName !== undefined}
            aria-describedby="signup-name-error"
            {...register('displayName')}
          />
          <FieldError
            id="signup-name-error"
            message={errors.displayName?.message}
          />
        </div>
        <div>
          <label htmlFor="signup-password">{t('auth.signup.password')}</label>
          <input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            aria-invalid={errors.password !== undefined}
            aria-describedby="signup-password-error signup-password-hint"
            {...register('password')}
          />
          <p id="signup-password-hint">{t('password.hint')}</p>
          <FieldError
            id="signup-password-error"
            message={errors.password?.message}
          />
        </div>
        <div>
          <input
            id="signup-terms"
            type="checkbox"
            aria-invalid={errors.acceptTerms !== undefined}
            aria-describedby="signup-terms-error"
            {...register('acceptTerms')}
          />
          <label htmlFor="signup-terms">
            {t('auth.signup.terms', { version: TERMS_CURRENT_VERSION })}
          </label>
          <FieldError
            id="signup-terms-error"
            message={errors.acceptTerms?.message}
          />
        </div>
        <ApiErrorAlert error={signup.error} />
        <button type="submit" disabled={isSubmitting || signup.isPending}>
          {t('auth.signup.submit')}
        </button>
      </form>
      <p>
        {t('auth.signup.haveAccount')}{' '}
        <Link to="/auth/signin">{t('auth.signup.signinLink')}</Link>
      </p>
    </main>
  );
}
