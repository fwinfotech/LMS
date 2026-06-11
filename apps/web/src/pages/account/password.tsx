import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { passwordPolicySchema, z } from '@repo/shared';
import { apiClient, useAuth } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { AccountNav, SignInRequired } from '../../components/account-nav';

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, { message: 'required' }),
  newPassword: passwordPolicySchema,
});

type ChangePasswordValues = z.infer<typeof changePasswordSchema>;

/**
 * T094 — authenticated password change (US6-AS5): requires the current
 * password; the API revokes all other sessions on success.
 */
export function PasswordPage() {
  const { t } = useTranslation();
  const { signedIn } = useAuth();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  const change = useMutation({
    mutationFn: async (values: ChangePasswordValues) =>
      unwrap(await apiClient.POST('/me/password', { body: values })),
    onSuccess: () => reset(),
  });

  if (!signedIn) return <SignInRequired />;

  return (
    <main>
      <AccountNav />
      <h1>{t('account.password.title')}</h1>
      {change.isSuccess ? (
        <p role="status">{t('account.password.changed')}</p>
      ) : null}
      <form
        noValidate
        onSubmit={handleSubmit((values) => change.mutate(values))}
      >
        <div>
          <label htmlFor="password-current">
            {t('account.password.current')}
          </label>
          <input
            id="password-current"
            type="password"
            autoComplete="current-password"
            aria-invalid={errors.currentPassword !== undefined}
            aria-describedby="password-current-error"
            {...register('currentPassword')}
          />
          <FieldError
            id="password-current-error"
            message={errors.currentPassword?.message}
          />
        </div>
        <div>
          <label htmlFor="password-new">{t('account.password.new')}</label>
          <input
            id="password-new"
            type="password"
            autoComplete="new-password"
            aria-invalid={errors.newPassword !== undefined}
            aria-describedby="password-new-error password-new-hint"
            {...register('newPassword')}
          />
          <p id="password-new-hint">{t('password.hint')}</p>
          <FieldError
            id="password-new-error"
            message={errors.newPassword?.message}
          />
        </div>
        <ApiErrorAlert error={change.error} />
        <button type="submit" disabled={isSubmitting || change.isPending}>
          {t('account.password.submit')}
        </button>
      </form>
    </main>
  );
}
