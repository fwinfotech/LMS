import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { z } from '@repo/shared';
import { apiClient, getSession, setSession, useAuth } from '../../hooks/use-auth';
import { unwrap } from '../../lib/api-error';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';

const createOrgSchema = z.object({
  name: z.string().min(1, { message: 'name_required' }),
});

type CreateOrgFormValues = z.infer<typeof createOrgSchema>;

/**
 * T042 — post-sign-in organization creation (US1-AS1): the creator becomes
 * OWNER. Typed EMAIL_NOT_VERIFIED (403) and ALREADY_IN_ORGANIZATION (409)
 * states render inline.
 */
export function OrgCreatePage() {
  const { t } = useTranslation();
  const { signedIn } = useAuth();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CreateOrgFormValues>({
    resolver: zodResolver(createOrgSchema),
    defaultValues: { name: '' },
  });

  const createOrg = useMutation({
    mutationFn: async (values: CreateOrgFormValues) =>
      unwrap(await apiClient.POST('/orgs', { body: { name: values.name } })),
    onSuccess: (data) => {
      const current = getSession();
      if (current !== null) {
        setSession({
          ...current,
          membership: {
            organizationId: data.organization.id,
            role: data.membership.role,
          },
        });
      }
    },
  });

  if (!signedIn) {
    return (
      <main>
        <h1>{t('org.create.title')}</h1>
        <p role="alert">{t('org.create.signinFirst')}</p>
        <Link to="/auth/signin">{t('auth.signin.title')}</Link>
      </main>
    );
  }

  if (createOrg.isSuccess) {
    return (
      <main>
        <h1>{t('org.create.title')}</h1>
        <p role="status">
          {t('org.create.success', { name: createOrg.data.organization.name })}
        </p>
        <Link to="/">{t('common.homeLink')}</Link>
      </main>
    );
  }

  return (
    <main>
      <h1>{t('org.create.title')}</h1>
      <form
        noValidate
        onSubmit={handleSubmit((values) => createOrg.mutate(values))}
      >
        <div>
          <label htmlFor="org-name">{t('org.create.name')}</label>
          <input
            id="org-name"
            type="text"
            aria-invalid={errors.name !== undefined}
            aria-describedby="org-name-error"
            {...register('name')}
          />
          <FieldError id="org-name-error" message={errors.name?.message} />
        </div>
        <ApiErrorAlert error={createOrg.error} />
        <button type="submit" disabled={isSubmitting || createOrg.isPending}>
          {t('org.create.submit')}
        </button>
      </form>
    </main>
  );
}
