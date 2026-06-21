import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { z } from '@repo/shared';
import { apiClient } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';

const forgotSchema = z.object({
  email: z.email({ message: 'invalid_email' }),
});

type ForgotFormValues = z.infer<typeof forgotSchema>;

/**
 * T093 — self-service password reset request. The API answers 202-style
 * success regardless of whether the account exists (no enumeration), so the
 * page always shows the same confirmation.
 */
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotFormValues>({
    resolver: zodResolver(forgotSchema),
    defaultValues: { email: '' },
  });

  const forgot = useMutation({
    mutationFn: async (values: ForgotFormValues) =>
      unwrap(
        await apiClient.POST('/auth/password/forgot', {
          body: { email: values.email },
        }),
      ),
  });

  if (forgot.isSuccess) {
    return (
      <main>
        <h1>{t('auth.forgot.title')}</h1>
        <p role="status">{t('auth.forgot.sent')}</p>
      </main>
    );
  }

  return (
    <main>
      <h1>{t('auth.forgot.title')}</h1>
      <form
        noValidate
        onSubmit={handleSubmit((values) => forgot.mutate(values))}
      >
        <div>
          <label htmlFor="forgot-email">{t('auth.forgot.email')}</label>
          <input
            id="forgot-email"
            type="email"
            autoComplete="email"
            aria-invalid={errors.email !== undefined}
            aria-describedby="forgot-email-error"
            {...register('email')}
          />
          <FieldError id="forgot-email-error" message={errors.email?.message} />
        </div>
        <ApiErrorAlert error={forgot.error} />
        <button type="submit" disabled={isSubmitting || forgot.isPending}>
          {t('auth.forgot.submit')}
        </button>
      </form>
    </main>
  );
}
