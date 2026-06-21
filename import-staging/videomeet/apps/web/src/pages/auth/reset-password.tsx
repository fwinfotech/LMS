import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { passwordPolicySchema, z } from '@repo/shared';
import { apiClient } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';

const resetSchema = z.object({
  newPassword: passwordPolicySchema,
});

type ResetFormValues = z.infer<typeof resetSchema>;

/**
 * T093 — completes the single-use 60-minute reset link (`?token=`).
 * Used/expired tokens render as typed 409 states (US6-AS4).
 */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetFormValues>({
    resolver: zodResolver(resetSchema),
    defaultValues: { newPassword: '' },
  });

  const reset = useMutation({
    mutationFn: async (input: { token: string; newPassword: string }) =>
      unwrap(
        await apiClient.POST('/auth/password/reset', {
          body: input,
        }),
      ),
  });

  if (token === null || token === '') {
    return (
      <main>
        <h1>{t('auth.reset.title')}</h1>
        <p role="alert">{t('auth.reset.tokenMissing')}</p>
      </main>
    );
  }

  if (reset.isSuccess) {
    return (
      <main>
        <h1>{t('auth.reset.title')}</h1>
        <p role="status">{t('auth.reset.success')}</p>
        <Link to="/auth/signin">{t('auth.reset.signinCta')}</Link>
      </main>
    );
  }

  return (
    <main>
      <h1>{t('auth.reset.title')}</h1>
      <form
        noValidate
        onSubmit={handleSubmit((values) =>
          reset.mutate({ token, newPassword: values.newPassword }),
        )}
      >
        <div>
          <label htmlFor="reset-password">{t('auth.reset.password')}</label>
          <input
            id="reset-password"
            type="password"
            autoComplete="new-password"
            aria-invalid={errors.newPassword !== undefined}
            aria-describedby="reset-password-error reset-password-hint"
            {...register('newPassword')}
          />
          <p id="reset-password-hint">{t('password.hint')}</p>
          <FieldError
            id="reset-password-error"
            message={errors.newPassword?.message}
          />
        </div>
        <ApiErrorAlert error={reset.error} />
        <button type="submit" disabled={isSubmitting || reset.isPending}>
          {t('auth.reset.submit')}
        </button>
      </form>
    </main>
  );
}
