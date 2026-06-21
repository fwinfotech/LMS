import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { z } from '@repo/shared';
import { apiClient, getSession, setSession, useAuth } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { AccountNav, SignInRequired } from '../../components/account-nav';

const profileSchema = z.object({
  displayName: z.string().min(1, { message: 'name_required' }),
});

type ProfileValues = z.infer<typeof profileSchema>;

/**
 * T108 — DPDP correction right (FR-042): display-name correction via
 * PATCH /me, audited server-side with old/new values.
 */
export function ProfilePage() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    values: { displayName: session?.account.displayName ?? '' },
  });

  const save = useMutation({
    mutationFn: async (values: ProfileValues) =>
      unwrap(await apiClient.PATCH('/me', { body: values })),
    onSuccess: (data) => {
      const current = getSession();
      if (current !== null) {
        setSession({ ...current, account: data.account });
      }
    },
  });

  if (session === null) return <SignInRequired />;

  return (
    <main>
      <AccountNav />
      <h1>{t('account.profile.title')}</h1>
      {save.isSuccess ? (
        <p role="status">{t('account.profile.saved')}</p>
      ) : null}
      <form noValidate onSubmit={handleSubmit((values) => save.mutate(values))}>
        <div>
          <label htmlFor="profile-name">
            {t('account.profile.displayName')}
          </label>
          <input
            id="profile-name"
            type="text"
            autoComplete="name"
            aria-invalid={errors.displayName !== undefined}
            aria-describedby="profile-name-error"
            {...register('displayName')}
          />
          <FieldError
            id="profile-name-error"
            message={errors.displayName?.message}
          />
        </div>
        <ApiErrorAlert error={save.error} />
        <button type="submit" disabled={isSubmitting || save.isPending}>
          {t('account.profile.save')}
        </button>
      </form>
    </main>
  );
}
