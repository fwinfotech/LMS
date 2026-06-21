import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { roleHasPermission, z } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import {
  useCreateWebhookSubscription,
  useDeleteWebhookSubscription,
  useReplayDelivery,
  useUpdateWebhookSubscription,
  useWebhookDeliveries,
  useWebhookEventCatalog,
  useWebhookSubscriptions,
  type IssuedWebhookSubscriptionDto,
} from '../../hooks/use-integrations';
import { ApiErrorText, FieldErrorText } from '../../components/api-error-text';
import { SecretOncePanel } from '../../components/secret-once-panel';
import { formatDateTime } from '../../lib/app-config';
import {
  deliveryStatusLabel,
  subscriptionStatusLabel,
  type DeliveryStatus,
  type SubscriptionStatus,
} from '../../lib/labels';

/**
 * Feature 019 (US2) — the webhook surface. A register form (url + an event-type
 * multiselect populated from the GET event-catalog — the catalog is the source of
 * truth) that shows the `signingSecret` EXACTLY ONCE, the subscription list with
 * enable/disable/delete, and the org-scoped delivery log (status by TEXT; attempt
 * count; last response code) with a replay action. Typed errors (UNKNOWN_EVENT_TYPE,
 * DELIVERY_NOT_REPLAYABLE) surface via ApiErrorText. Authorization is always
 * server-side. Mirrors apps/admin's WebhooksPage.
 */
const registerSchema = z.object({
  url: z.string().url({ message: 'invalid' }),
});

type RegisterFormValues = z.infer<typeof registerSchema>;

export function AdminWebhooksScreen() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;

  const canManage =
    org !== null && roleHasPermission(org.role, 'integration:manage');

  const catalog = useWebhookEventCatalog(orgId, { enabled: orgId !== null });
  const subs = useWebhookSubscriptions(orgId, { enabled: orgId !== null });
  const deliveries = useWebhookDeliveries(orgId, {}, { enabled: orgId !== null });
  const create = useCreateWebhookSubscription(orgId ?? '');
  const update = useUpdateWebhookSubscription(orgId ?? '');
  const remove = useDeleteWebhookSubscription(orgId ?? '');
  const replay = useReplayDelivery(orgId ?? '');

  const [issued, setIssued] = useState<IssuedWebhookSubscriptionDto | null>(
    null,
  );
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [typeError, setTypeError] = useState(false);

  const {
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { url: '' },
  });

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('integrations.webhooks.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const catalogTypes = catalog.data?.eventTypes ?? [];
  const subItems = subs.data?.pages.flatMap((page) => page.items) ?? [];
  const deliveryItems = deliveries.data?.pages.flatMap((page) => page.items) ?? [];

  const toggleType = (type: string): void => {
    setSelectedTypes((cur) =>
      cur.includes(type) ? cur.filter((x) => x !== type) : [...cur, type],
    );
  };

  const onRegister = handleSubmit((values) => {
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
  });

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('integrations.webhooks.title')}
      </Text>
      <Text style={styles.intro}>{t('integrations.webhooks.intro')}</Text>
      {!canManage ? (
        <Text style={styles.readOnly} accessibilityRole="text">
          {t('integrations.webhooks.readOnlyNote')}
        </Text>
      ) : null}

      {issued !== null ? (
        <View>
          <SecretOncePanel
            heading={t('integrations.webhooks.issuedSecretHeading')}
            fields={[
              {
                label: t('integrations.webhooks.signingSecretLabel'),
                value: issued.signingSecret,
              },
            ]}
            testID="webhook-secret-panel"
          />
          <Pressable
            style={styles.smallButtonOutline}
            accessibilityRole="button"
            onPress={() => setIssued(null)}
            testID="webhook-secret-dismiss"
          >
            <Text style={styles.smallButtonOutlineText}>
              {t('integrations.secretOnce.dismiss')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {canManage ? (
        <View style={styles.formBox}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('integrations.webhooks.registerHeading')}
          </Text>
          <ApiErrorText error={create.error} />

          <Text style={styles.label}>{t('integrations.webhooks.url')}</Text>
          <Controller
            control={control}
            name="url"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={styles.input}
                accessibilityLabel={t('integrations.webhooks.url')}
                placeholder="https://example.com/hook"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                value={value}
                onBlur={onBlur}
                onChangeText={onChange}
              />
            )}
          />
          <FieldErrorText message={errors.url?.message} />

          <Text style={styles.label}>
            {t('integrations.webhooks.eventTypes')}
          </Text>
          <Text style={styles.hint}>
            {t('integrations.webhooks.eventTypesHint')}
          </Text>
          <View style={styles.chips}>
            {catalogTypes.map((type) => {
              const selected = selectedTypes.includes(type);
              return (
                <Pressable
                  key={type}
                  style={[styles.chip, selected ? styles.chipSelected : null]}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  onPress={() => toggleType(type)}
                  testID={`webhook-event-${type}`}
                >
                  <Text
                    style={selected ? styles.chipTextSelected : styles.chipText}
                  >
                    {type}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {typeError ? (
            <Text
              style={styles.fieldError}
              accessibilityRole="alert"
              testID="webhook-event-error"
            >
              {t('integrations.webhooks.eventTypesRequired')}
            </Text>
          ) : null}

          <Pressable
            style={styles.button}
            accessibilityRole="button"
            accessibilityState={{ disabled: create.isPending }}
            disabled={create.isPending}
            onPress={onRegister}
            testID="webhook-register-submit"
          >
            <Text style={styles.buttonText}>
              {create.isPending
                ? t('integrations.webhooks.registering')
                : t('integrations.webhooks.register')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('integrations.webhooks.subscriptionsHeading')}
      </Text>
      <ApiErrorText error={update.error} />
      <ApiErrorText error={remove.error} />
      {subs.isPending ? (
        <Text accessibilityRole="text">
          {t('integrations.webhooks.subsLoading')}
        </Text>
      ) : null}
      <ApiErrorText error={subs.error} />
      {subs.isSuccess && subItems.length === 0 ? (
        <Text accessibilityRole="text">
          {t('integrations.webhooks.subsEmpty')}
        </Text>
      ) : null}
      {subItems.map((sub) => (
        <View key={sub.id} style={styles.row} testID={`webhook-sub-${sub.id}`}>
          <Text style={styles.rowTitle}>{sub.url}</Text>
          <Text style={styles.rowMeta}>{sub.eventTypes.join(', ')}</Text>
          <Text
            style={styles.rowStatus}
            accessibilityRole="text"
            testID={`webhook-sub-status-${sub.id}`}
          >
            {subscriptionStatusLabel(t, sub.status as SubscriptionStatus)}
          </Text>
          {canManage ? (
            <View style={styles.rowActions}>
              <Pressable
                style={styles.smallButtonOutline}
                accessibilityRole="button"
                accessibilityState={{ disabled: update.isPending }}
                disabled={update.isPending}
                onPress={() =>
                  update.mutate({
                    id: sub.id,
                    body: {
                      status: sub.status === 'ENABLED' ? 'DISABLED' : 'ENABLED',
                    },
                  })
                }
                testID={`webhook-toggle-${sub.id}`}
              >
                <Text style={styles.smallButtonOutlineText}>
                  {sub.status === 'ENABLED'
                    ? t('integrations.webhooks.disable')
                    : t('integrations.webhooks.enable')}
                </Text>
              </Pressable>
              <Pressable
                style={styles.smallButtonOutline}
                accessibilityRole="button"
                accessibilityState={{ disabled: remove.isPending }}
                disabled={remove.isPending}
                onPress={() => remove.mutate(sub.id)}
                testID={`webhook-delete-${sub.id}`}
              >
                <Text style={styles.smallButtonOutlineText}>
                  {t('integrations.webhooks.delete')}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ))}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('integrations.webhooks.deliveriesHeading')}
      </Text>
      <ApiErrorText error={replay.error} />
      {replay.isSuccess ? (
        <Text style={styles.saved} accessibilityRole="text">
          {t('integrations.webhooks.replayed')}
        </Text>
      ) : null}
      {deliveries.isPending ? (
        <Text accessibilityRole="text">
          {t('integrations.webhooks.deliveriesLoading')}
        </Text>
      ) : null}
      <ApiErrorText error={deliveries.error} />
      {deliveries.isSuccess && deliveryItems.length === 0 ? (
        <Text accessibilityRole="text">
          {t('integrations.webhooks.deliveriesEmpty')}
        </Text>
      ) : null}
      {deliveryItems.map((delivery) => (
        <View
          key={delivery.id}
          style={styles.row}
          testID={`webhook-delivery-${delivery.id}`}
        >
          <Text style={styles.rowTitle}>{delivery.eventType}</Text>
          <Text
            style={styles.rowStatus}
            accessibilityRole="text"
            testID={`webhook-delivery-status-${delivery.id}`}
          >
            {deliveryStatusLabel(t, delivery.status as DeliveryStatus)}
          </Text>
          <Text style={styles.rowMeta}>
            {t('integrations.webhooks.attempt', { count: delivery.attempt })} ·{' '}
            {delivery.lastResponseCode !== null
              ? delivery.lastResponseCode
              : t('integrations.webhooks.noResponseCode')}
          </Text>
          <Text style={styles.rowMeta}>
            {formatDateTime(delivery.createdAt, i18n.language)}
          </Text>
          {canManage ? (
            <Pressable
              style={styles.smallButtonOutline}
              accessibilityRole="button"
              accessibilityState={{ disabled: replay.isPending }}
              disabled={replay.isPending}
              onPress={() => replay.mutate(delivery.id)}
              testID={`webhook-replay-${delivery.id}`}
            >
              <Text style={styles.smallButtonOutlineText}>
                {t('integrations.webhooks.replay')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 4 },
  title: { fontSize: 22, fontWeight: '600' },
  intro: { fontSize: 14, color: '#444' },
  readOnly: { fontSize: 13, color: '#7a3d00' },
  formBox: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginTop: 8,
    gap: 2,
  },
  sectionTitle: { fontSize: 16, fontWeight: '600', marginTop: 12 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 10, color: '#444' },
  hint: { fontSize: 12, color: '#444' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  fieldError: { color: '#b00020', fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  chip: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  chipSelected: { backgroundColor: '#1f6feb' },
  chipText: { color: '#1f6feb', fontSize: 13 },
  chipTextSelected: { color: '#ffffff', fontSize: 13 },
  button: {
    marginTop: 16,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  saved: { fontSize: 14, color: '#1a7f37' },
  row: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginTop: 8,
    gap: 1,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowMeta: { fontSize: 13, color: '#444' },
  rowStatus: { fontSize: 14, fontWeight: '600' },
  rowActions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  smallButtonOutline: {
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginTop: 8,
    alignSelf: 'flex-start',
  },
  smallButtonOutlineText: { color: '#1f6feb', fontSize: 14, fontWeight: '600' },
});
