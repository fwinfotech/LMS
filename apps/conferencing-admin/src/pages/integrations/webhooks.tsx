import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@repo/conferencing-domain';
import { roleHasPermission } from '@repo/conferencing-domain';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiErrorAlert, FieldError } from '../../components/api-error-alert';
import { useReplayDelivery, useWebhookDeliveries } from '../../hooks/use-webhook-deliveries';
import {
  type IssuedWebhookSubscriptionDto,
  useCreateWebhookSubscription,
  useDeleteWebhookSubscription,
  useUpdateWebhookSubscription,
  useWebhookEventCatalog,
  useWebhookSubscriptions,
} from '../../hooks/use-webhooks';
import { formatDateTime } from '../../lib/app-config';
import { SecretOncePanel } from './credentials';

/**
 * T058 — the admin webhook surface (F019/US2). A register form (url + an event-type
 * multiselect populated from GET event-catalog — the catalog is the source of truth)
 * that shows the `signingSecret` EXACTLY ONCE, the subscription list with
 * enable/disable/delete, and the org-scoped delivery log (status shown by TEXT, not
 * color; attempt count; last response code) with a replay action. Typed errors
 * (UNKNOWN_EVENT_TYPE, DELIVERY_NOT_REPLAYABLE) surface via the localized
 * ApiErrorAlert. WCAG 2.2 AA; authorization is always server-side.
 */

const registerSchema = z.object({
  url: z.string().url({ message: 'invalid' }),
});

type RegisterFormValues = z.infer<typeof registerSchema>;

export function WebhooksPage() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const [issued, setIssued] = useState<IssuedWebhookSubscriptionDto | null>(null);
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [typeError, setTypeError] = useState(false);

  const catalog = useWebhookEventCatalog(org?.orgId ?? null, { enabled: org !== null });
  const subs = useWebhookSubscriptions(org?.orgId ?? null, { enabled: org !== null });
  const deliveries = useWebhookDeliveries(org?.orgId ?? null, {}, { enabled: org !== null });
  const create = useCreateWebhookSubscription(org?.orgId ?? '');
  const update = useUpdateWebhookSubscription(org?.orgId ?? '');
  const remove = useDeleteWebhookSubscription(org?.orgId ?? '');
  const replay = useReplayDelivery(org?.orgId ?? '');

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { url: '' },
  });

  if (org === null) return <SignInGate />;
  const canManage = roleHasPermission(org.role, 'integration:manage');
  const canRead = roleHasPermission(org.role, 'integration:read');
  const catalogTypes = catalog.data?.eventTypes ?? [];
  const subItems = subs.data?.pages.flatMap((p) => p.items) ?? [];
  const deliveryItems = deliveries.data?.pages.flatMap((p) => p.items) ?? [];

  const toggleType = (type: string): void => {
    setSelectedTypes((cur) =>
      cur.includes(type) ? cur.filter((x) => x !== type) : [...cur, type],
    );
  };

  const onRegister = (values: RegisterFormValues): void => {
    if (selectedTypes.length === 0) {
      setTypeError(true);
      return;
    }
    setTypeError(false);
    create.mutate(
      { url: values.url, eventTypes: selectedTypes },
      {
        onSuccess: (sub) => {
          setIssued(sub);
          setSelectedTypes([]);
          reset();
        },
      },
    );
  };

  return (
    <main>
      <AdminNav />
      <h1>{t('integrations.webhooks.title')}</h1>
      <p>{t('integrations.webhooks.intro')}</p>
      {!canManage && canRead && <p>{t('integrations.webhooks.readOnlyNote')}</p>}

      {issued !== null && (
        <SecretOncePanel
          heading={t('integrations.webhooks.issuedSecretHeading')}
          fields={[
            {
              label: t('integrations.webhooks.signingSecretLabel'),
              value: issued.signingSecret,
            },
          ]}
          testId="webhook-secret-panel"
          onDismiss={() => setIssued(null)}
        />
      )}

      {canManage && (
        <section aria-label={t('integrations.webhooks.registerHeading')}>
          <h2>{t('integrations.webhooks.registerHeading')}</h2>
          {create.isError && <ApiErrorAlert error={create.error} />}
          <form noValidate onSubmit={handleSubmit(onRegister)} data-testid="webhook-register-form">
            <div>
              <label htmlFor="wh-url">{t('integrations.webhooks.url')}</label>
              <input
                id="wh-url"
                type="url"
                aria-invalid={errors.url !== undefined}
                aria-describedby="wh-url-error"
                {...register('url')}
              />
              <FieldError id="wh-url-error" message={errors.url?.message} />
            </div>
            <fieldset data-testid="webhook-event-types">
              <legend>{t('integrations.webhooks.eventTypes')}</legend>
              <span>{t('integrations.webhooks.eventTypesHint')}</span>
              {catalogTypes.map((type) => (
                <label key={type}>
                  <input
                    type="checkbox"
                    value={type}
                    checked={selectedTypes.includes(type)}
                    onChange={() => toggleType(type)}
                    data-testid={`webhook-event-${type}`}
                  />
                  {type}
                </label>
              ))}
              {typeError && (
                <p role="alert" data-testid="webhook-event-error">
                  {t('integrations.webhooks.eventTypesHint')}
                </p>
              )}
            </fieldset>
            <button
              type="submit"
              disabled={isSubmitting || create.isPending}
              data-testid="webhook-register-submit"
            >
              {create.isPending
                ? t('integrations.webhooks.registering')
                : t('integrations.webhooks.register')}
            </button>
          </form>
        </section>
      )}

      <section aria-label={t('integrations.webhooks.subscriptionsHeading')}>
        <h2>{t('integrations.webhooks.subscriptionsHeading')}</h2>
        {(update.isError || remove.isError) && (
          <ApiErrorAlert error={update.error ?? remove.error} />
        )}
        {subs.isError ? (
          <ApiErrorAlert error={subs.error} />
        ) : subs.isLoading ? (
          <p>{t('integrations.webhooks.subsLoading')}</p>
        ) : subItems.length === 0 ? (
          <p>{t('integrations.webhooks.subsEmpty')}</p>
        ) : (
          <table data-testid="webhook-subs-table">
            <thead>
              <tr>
                <th>{t('integrations.webhooks.subColumns.url')}</th>
                <th>{t('integrations.webhooks.subColumns.eventTypes')}</th>
                <th>{t('integrations.webhooks.subColumns.status')}</th>
                <th>{t('integrations.webhooks.subColumns.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {subItems.map((sub) => (
                <tr key={sub.id} data-testid={`webhook-sub-${sub.id}`}>
                  <td>{sub.url}</td>
                  <td>{sub.eventTypes.join(', ')}</td>
                  <td data-testid={`webhook-sub-status-${sub.id}`}>
                    {t(`integrations.webhooks.subStatus.${sub.status}`)}
                  </td>
                  <td>
                    <button
                      type="button"
                      disabled={!canManage || update.isPending}
                      onClick={() =>
                        update.mutate({
                          id: sub.id,
                          body: { status: sub.status === 'ENABLED' ? 'DISABLED' : 'ENABLED' },
                        })
                      }
                      data-testid={`webhook-toggle-${sub.id}`}
                    >
                      {sub.status === 'ENABLED'
                        ? t('integrations.webhooks.disable')
                        : t('integrations.webhooks.enable')}
                    </button>
                    <button
                      type="button"
                      disabled={!canManage || remove.isPending}
                      onClick={() => remove.mutate(sub.id)}
                      data-testid={`webhook-delete-${sub.id}`}
                    >
                      {t('integrations.webhooks.delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-label={t('integrations.webhooks.deliveriesHeading')}>
        <h2>{t('integrations.webhooks.deliveriesHeading')}</h2>
        {replay.isError && <ApiErrorAlert error={replay.error} />}
        {deliveries.isError ? (
          <ApiErrorAlert error={deliveries.error} />
        ) : deliveries.isLoading ? (
          <p>{t('integrations.webhooks.deliveriesLoading')}</p>
        ) : deliveryItems.length === 0 ? (
          <p>{t('integrations.webhooks.deliveriesEmpty')}</p>
        ) : (
          <table data-testid="webhook-deliveries-table">
            <thead>
              <tr>
                <th>{t('integrations.webhooks.delColumns.eventType')}</th>
                <th>{t('integrations.webhooks.delColumns.status')}</th>
                <th>{t('integrations.webhooks.delColumns.attempt')}</th>
                <th>{t('integrations.webhooks.delColumns.lastResponseCode')}</th>
                <th>{t('integrations.webhooks.delColumns.createdAt')}</th>
                <th>{t('integrations.webhooks.delColumns.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {deliveryItems.map((d) => (
                <tr key={d.id} data-testid={`webhook-delivery-${d.id}`}>
                  <td>{d.eventType}</td>
                  <td data-testid={`webhook-delivery-status-${d.id}`}>
                    {t(`integrations.webhooks.deliveryStatus.${d.status}`)}
                  </td>
                  <td data-testid={`webhook-delivery-attempt-${d.id}`}>{d.attempt}</td>
                  <td data-testid={`webhook-delivery-code-${d.id}`}>
                    {d.lastResponseCode !== null
                      ? d.lastResponseCode
                      : t('integrations.webhooks.noResponseCode')}
                  </td>
                  <td>{formatDateTime(d.createdAt, i18n.language)}</td>
                  <td>
                    <button
                      type="button"
                      disabled={!canManage || replay.isPending}
                      onClick={() => replay.mutate(d.id)}
                      data-testid={`webhook-replay-${d.id}`}
                    >
                      {t('integrations.webhooks.replay')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {replay.isSuccess && <p role="status">{t('integrations.webhooks.replayed')}</p>}
      </section>
    </main>
  );
}
