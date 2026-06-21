import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { roleHasPermission, z } from '@repo/shared';
import { apiClient } from '../../hooks/use-auth';
import { unwrap, unwrapVoid } from '../../lib/api-error';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';

const profileSchema = z.object({
  name: z.string().min(1, { message: 'name_required' }),
  invitationValidityDays: z
    .number({ message: 'days_range' })
    .int({ message: 'days_range' })
    .min(1, { message: 'days_range' })
    .max(30, { message: 'days_range' }),
});

type ProfileFormValues = z.infer<typeof profileSchema>;

const DOMAIN_PATTERN =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

const domainSchema = z.object({
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(DOMAIN_PATTERN, { message: 'domain_invalid' }),
});

type DomainFormValues = z.infer<typeof domainSchema>;

/**
 * T085 — org settings (US5): profile (name, invitationValidityDays 1–30)
 * and the allowed-domain list with exact-label semantics (subdomains listed
 * separately); typed 403/409 states (incl. DOMAIN_ALREADY_LISTED).
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const org = useOrgContext();
  const queryClient = useQueryClient();
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null);

  const organization = useQuery({
    queryKey: ['organization', org?.orgId],
    enabled: org !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}', {
          params: { path: { orgId: org?.orgId ?? '' } },
        }),
      ),
  });

  const profileForm = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    values: {
      name: organization.data?.organization.name ?? '',
      invitationValidityDays:
        organization.data?.organization.invitationValidityDays ?? 7,
    },
  });

  const saveProfile = useMutation({
    mutationFn: async (values: ProfileFormValues) =>
      unwrap(
        await apiClient.PATCH('/orgs/{orgId}', {
          params: { path: { orgId: org?.orgId ?? '' } },
          body: values,
        }),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ['organization'] }),
  });

  const domainForm = useForm<DomainFormValues>({
    resolver: zodResolver(domainSchema),
    defaultValues: { domain: '' },
  });

  const addDomain = useMutation({
    mutationFn: async (values: DomainFormValues) =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/domains', {
          params: { path: { orgId: org?.orgId ?? '' } },
          body: values,
        }),
      ),
    onSuccess: () => {
      domainForm.reset();
      void queryClient.invalidateQueries({ queryKey: ['organization'] });
    },
  });

  const removeDomain = useMutation({
    mutationFn: async (domain: string) => {
      unwrapVoid(
        await apiClient.DELETE('/orgs/{orgId}/domains/{domain}', {
          params: { path: { orgId: org?.orgId ?? '', domain } },
        }),
      );
    },
    onSuccess: () => {
      setConfirmingRemove(null);
      void queryClient.invalidateQueries({ queryKey: ['organization'] });
    },
  });

  if (org === null) return <SignInGate />;

  const canUpdateSettings = roleHasPermission(org.role, 'org:settings:update');
  const canManageDomains = roleHasPermission(org.role, 'org:domains:manage');
  const domains = organization.data?.organization.domains ?? [];

  return (
    <main>
      <AdminNav />
      <h1>{t('settings.title')}</h1>
      {organization.isPending ? <p>{t('common.loading')}</p> : null}
      <ApiErrorAlert error={organization.error} />

      {organization.isSuccess ? (
        <>
          <section aria-label={t('settings.profileTitle')}>
            <h2>{t('settings.profileTitle')}</h2>
            {canUpdateSettings ? (
              <>
                {saveProfile.isSuccess ? (
                  <p role="status">{t('settings.saved')}</p>
                ) : null}
                <form
                  noValidate
                  onSubmit={profileForm.handleSubmit((values) =>
                    saveProfile.mutate(values),
                  )}
                >
                  <div>
                    <label htmlFor="settings-name">{t('settings.name')}</label>
                    <input
                      id="settings-name"
                      type="text"
                      aria-invalid={
                        profileForm.formState.errors.name !== undefined
                      }
                      aria-describedby="settings-name-error"
                      {...profileForm.register('name')}
                    />
                    <FieldError
                      id="settings-name-error"
                      message={profileForm.formState.errors.name?.message}
                    />
                  </div>
                  <div>
                    <label htmlFor="settings-validity">
                      {t('settings.validityDays')}
                    </label>
                    <input
                      id="settings-validity"
                      type="number"
                      min={1}
                      max={30}
                      aria-invalid={
                        profileForm.formState.errors.invitationValidityDays !==
                        undefined
                      }
                      aria-describedby="settings-validity-error settings-validity-hint"
                      {...profileForm.register('invitationValidityDays', {
                        valueAsNumber: true,
                      })}
                    />
                    <p id="settings-validity-hint">
                      {t('settings.validityHint')}
                    </p>
                    <FieldError
                      id="settings-validity-error"
                      message={
                        profileForm.formState.errors.invitationValidityDays
                          ?.message
                      }
                    />
                  </div>
                  <ApiErrorAlert error={saveProfile.error} />
                  <button type="submit" disabled={saveProfile.isPending}>
                    {t('settings.save')}
                  </button>
                </form>
              </>
            ) : (
              <p>
                {t('settings.name')}: {organization.data.organization.name} —{' '}
                {t('settings.validityDays')}:{' '}
                {organization.data.organization.invitationValidityDays}
              </p>
            )}
          </section>

          <section aria-label={t('settings.domainsTitle')}>
            <h2>{t('settings.domainsTitle')}</h2>
            <p>{t('settings.domainsHint')}</p>
            {domains.length === 0 ? (
              <p>{t('settings.empty')}</p>
            ) : (
              <ul>
                {domains.map((domain) => (
                  <li key={domain}>
                    <code>{domain}</code>{' '}
                    {canManageDomains ? (
                      confirmingRemove === domain ? (
                        <>
                          <button
                            type="button"
                            disabled={removeDomain.isPending}
                            onClick={() => removeDomain.mutate(domain)}
                          >
                            {t('common.confirm')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingRemove(null)}
                          >
                            {t('common.cancel')}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingRemove(domain)}
                        >
                          {t('settings.remove')}
                        </button>
                      )
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {removeDomain.isSuccess ? (
              <p role="status">{t('settings.removed')}</p>
            ) : null}
            <ApiErrorAlert error={removeDomain.error} />
            {canManageDomains ? (
              <>
                {addDomain.isSuccess ? (
                  <p role="status">{t('settings.added')}</p>
                ) : null}
                <form
                  noValidate
                  onSubmit={domainForm.handleSubmit((values) =>
                    addDomain.mutate(values),
                  )}
                >
                  <label htmlFor="settings-domain">
                    {t('settings.domain')}
                  </label>
                  <input
                    id="settings-domain"
                    type="text"
                    autoComplete="off"
                    aria-invalid={
                      domainForm.formState.errors.domain !== undefined
                    }
                    aria-describedby="settings-domain-error"
                    {...domainForm.register('domain')}
                  />
                  <FieldError
                    id="settings-domain-error"
                    message={domainForm.formState.errors.domain?.message}
                  />
                  <ApiErrorAlert error={addDomain.error} />
                  <button type="submit" disabled={addDomain.isPending}>
                    {t('settings.add')}
                  </button>
                </form>
              </>
            ) : null}
          </section>
        </>
      ) : null}
    </main>
  );
}
