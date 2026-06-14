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
import { roleHasPermission } from '@repo/shared';
import { useOrgContext } from '../../context/auth-context';
import {
  formatInr,
  useAddOns,
  useChangePlan,
  useInvoices,
  usePlans,
  useSeats,
  useSetAddOn,
  useSubscription,
  useUpdateSeats,
} from '../../hooks/use-billing';
import { ApiErrorText } from '../../components/api-error-text';
import { apiErrorCode } from '../../lib/api-error';
import { formatDateTime } from '../../lib/app-config';

/**
 * Feature 015 — the billing console. Trial + subscription status, plan management,
 * seat management (seat-floor 409 surfaced as TEXT + downgrade notice), add-on
 * toggles, and the invoice list (INR/GST labels). `billing:read` to view; only an
 * Owner (`billing:manage`, MFA-gated server-side) sees the manage controls — the
 * server is the backstop (Article VI). Mirrors apps/admin's BillingPage. All over
 * the generated client only (Article XIX); status by TEXT (WCAG).
 */
export function AdminBillingScreen() {
  const { t, i18n } = useTranslation();
  const org = useOrgContext();
  const orgId = org?.orgId ?? null;
  const locale = i18n.language;

  const canManage =
    org !== null && roleHasPermission(org.role, 'billing:manage');

  const subscription = useSubscription(orgId);
  const seats = useSeats(orgId);
  const addOns = useAddOns(orgId);
  const invoices = useInvoices(orgId);
  const plans = usePlans(orgId);

  const changePlan = useChangePlan(orgId ?? '');
  const updateSeats = useUpdateSeats(orgId ?? '');
  const setAddOn = useSetAddOn(orgId ?? '');

  const [seatInput, setSeatInput] = useState('');
  const [seatError, setSeatError] = useState<string | null>(null);
  const [downgradeNotice, setDowngradeNotice] = useState<string[] | null>(null);

  if (org === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {t('billing.title')}
        </Text>
        <Text accessibilityRole="text">{t('admin.hub.signinFirst')}</Text>
      </View>
    );
  }

  const onChangePlan = (planKey: string): void => {
    setDowngradeNotice(null);
    changePlan.mutate(planKey, {
      onSuccess: (view) => {
        if (view.downgradeNotice != null) {
          setDowngradeNotice(view.downgradeNotice.exceeds);
        }
      },
    });
  };

  const onUpdateSeats = (): void => {
    setSeatError(null);
    const value = Number(seatInput.replace(/[^0-9]/g, ''));
    if (!Number.isInteger(value) || value < 1) {
      setSeatError(t('billing.seats.invalid'));
      return;
    }
    updateSeats.mutate(value, {
      onError: (error) => {
        setSeatError(
          apiErrorCode(error) === 'SEAT_FLOOR_BREACH'
            ? t('billing.seats.floorBreach')
            : t('billing.error'),
        );
      },
    });
  };

  const sub = subscription.data;
  const planCatalog = plans.data;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        {t('billing.title')}
      </Text>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('billing.status.heading')}
      </Text>
      {subscription.isPending ? (
        <Text accessibilityRole="text">{t('billing.loading')}</Text>
      ) : null}
      <ApiErrorText error={subscription.error} />
      {sub !== undefined ? (
        <View style={styles.section}>
          <Text style={styles.metric} testID="billing-plan-key">
            {t('billing.status.plan')}:{' '}
            {sub.planKey ?? t('billing.status.noPlan')}
          </Text>
          <Text style={styles.metric} testID="billing-state">
            {t('billing.status.state')}: {sub.status}
          </Text>
          {sub.trialEndsAt != null ? (
            <Text style={styles.metric} testID="billing-trial-ends">
              {t('billing.status.trialEnds', {
                time: formatDateTime(sub.trialEndsAt, locale),
              })}
            </Text>
          ) : null}
          <Text style={styles.metric} testID="billing-seat-allowance">
            {t('billing.status.seatAllowance', { count: sub.seatAllowance })}
          </Text>
        </View>
      ) : null}

      {canManage && planCatalog !== undefined ? (
        <>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('billing.plan.heading')}
          </Text>
          <ApiErrorText error={changePlan.error} />
          {planCatalog.plans.map((plan) => (
            <View key={plan.key} style={styles.section}>
              <Text style={styles.rowTitle}>{plan.name}</Text>
              <Text style={styles.metric}>
                {t('billing.plan.perSeat', {
                  price: formatInr(plan.perSeatPriceMinor, locale),
                })}
              </Text>
              <Pressable
                style={styles.smallButton}
                accessibilityRole="button"
                accessibilityState={{ disabled: changePlan.isPending }}
                disabled={changePlan.isPending}
                onPress={() => onChangePlan(plan.key)}
                testID={`billing-select-plan-${plan.key}`}
              >
                <Text style={styles.smallButtonText}>
                  {t('billing.plan.select')}
                </Text>
              </Pressable>
            </View>
          ))}
          {downgradeNotice != null ? (
            <Text
              style={styles.notice}
              accessibilityRole="text"
              testID="billing-downgrade-notice"
            >
              {t('billing.plan.downgradeNotice', {
                fields: downgradeNotice.join(', '),
              })}
            </Text>
          ) : null}
        </>
      ) : null}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('billing.seats.heading')}
      </Text>
      {seats.data !== undefined ? (
        <Text style={styles.metric} testID="billing-base-seats">
          {t('billing.seats.base', {
            base: seats.data.baseSeats,
            members: seats.data.activeMembers,
          })}
        </Text>
      ) : null}
      {canManage ? (
        <View style={styles.section}>
          <Text style={styles.label}>{t('billing.seats.label')}</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel={t('billing.seats.label')}
            keyboardType="number-pad"
            value={seatInput}
            onChangeText={setSeatInput}
            testID="billing-seat-input"
          />
          {seatError != null ? (
            <Text
              style={styles.fieldError}
              accessibilityRole="alert"
              testID="billing-seat-error"
            >
              {seatError}
            </Text>
          ) : null}
          <Pressable
            style={styles.smallButton}
            accessibilityRole="button"
            accessibilityState={{ disabled: updateSeats.isPending }}
            disabled={updateSeats.isPending}
            onPress={onUpdateSeats}
            testID="billing-seat-save"
          >
            <Text style={styles.smallButtonText}>{t('billing.seats.save')}</Text>
          </Pressable>
        </View>
      ) : null}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('billing.addOns.heading')}
      </Text>
      <ApiErrorText error={setAddOn.error} />
      {(addOns.data?.items ?? []).map((addOn) => (
        <View
          key={addOn.key}
          style={styles.section}
          testID={`billing-addon-${addOn.key}`}
        >
          <Text style={styles.rowTitle}>{addOn.name}</Text>
          <Text style={styles.metric}>{formatInr(addOn.priceMinor, locale)}</Text>
          <Text
            style={styles.metric}
            accessibilityRole="text"
            testID={`billing-addon-status-${addOn.key}`}
          >
            {addOn.status}
          </Text>
          {canManage ? (
            <Pressable
              style={styles.smallButtonOutline}
              accessibilityRole="button"
              onPress={() =>
                setAddOn.mutate({
                  addOnKey: addOn.key,
                  status: addOn.status === 'ENABLED' ? 'DISABLED' : 'ENABLED',
                })
              }
              testID={`billing-addon-toggle-${addOn.key}`}
            >
              <Text style={styles.smallButtonOutlineText}>
                {addOn.status === 'ENABLED'
                  ? t('billing.addOns.disable')
                  : t('billing.addOns.enable')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('billing.invoices.heading')}
      </Text>
      {invoices.data !== undefined && invoices.data.items.length > 0 ? (
        invoices.data.items.map((invoice) => (
          <View
            key={invoice.id}
            style={styles.section}
            testID={`billing-invoice-${invoice.id}`}
          >
            <Text style={styles.rowTitle}>{invoice.invoiceNumber}</Text>
            <Text style={styles.metric}>
              {t('billing.invoices.total', {
                amount: formatInr(invoice.totalMinor, locale),
              })}
            </Text>
            <Text style={styles.metric}>
              {t('billing.invoices.gstLine', {
                rate: invoice.taxRatePercent,
                amount: formatInr(invoice.taxAmountMinor, locale),
              })}
            </Text>
            <Text style={styles.metric}>
              {t('billing.invoices.issued', {
                time: formatDateTime(invoice.issuedAt, locale),
              })}
            </Text>
          </View>
        ))
      ) : (
        <Text accessibilityRole="text" testID="billing-no-invoices">
          {t('billing.invoices.none')}
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 4 },
  title: { fontSize: 22, fontWeight: '600' },
  sectionTitle: { fontSize: 16, fontWeight: '600', marginTop: 14 },
  section: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 12,
    marginTop: 6,
    gap: 2,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  metric: { fontSize: 14 },
  label: { fontSize: 13, fontWeight: '500', marginTop: 4, color: '#444' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  fieldError: { color: '#b00020', fontSize: 14 },
  notice: { fontSize: 14, color: '#7a3d00', marginTop: 6 },
  smallButton: {
    marginTop: 8,
    backgroundColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignSelf: 'flex-start',
  },
  smallButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  smallButtonOutline: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#1f6feb',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignSelf: 'flex-start',
  },
  smallButtonOutlineText: { color: '#1f6feb', fontSize: 14, fontWeight: '600' },
});
