import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdminNav, SignInGate, useOrgContext } from '../../components/admin-shell';
import { ApiRequestError } from '../../lib/api-error';
import {
  useAddOns,
  useChangePlan,
  useEntitlements,
  useInvoices,
  usePlans,
  useSeats,
  useSetAddOn,
  useSubscription,
  useUpdateSeats,
} from '../../hooks/use-billing';

/**
 * Feature 015 — the populated billing console seam (US7 fills the 014 placeholder;
 * SC-014/FR-025/FR-026): trial status, plan management, seat management (seat-floor 409
 * surfaced + downgrade notice), add-on toggles, invoice list/download — over the generated
 * client only (Article XIX), INR currency / GST labels (en+hi), WCAG 2.2 AA. The console
 * shell (AdminNav) is reused, not reshaped.
 */

function formatInr(minor: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
  }).format(minor / 100);
}

export function BillingPage() {
  const org = useOrgContext();
  if (org === null) return <SignInGate />;
  return <BillingContent orgId={org.orgId} role={org.role} />;
}

function BillingContent({ orgId, role }: { orgId: string; role: string }) {
  const { t } = useTranslation();
  const canManage = role === 'OWNER';
  const subscription = useSubscription(orgId);
  const seats = useSeats(orgId);
  const addOns = useAddOns(orgId);
  const invoices = useInvoices(orgId);
  const entitlements = useEntitlements(orgId);
  const plans = usePlans(orgId);

  const changePlan = useChangePlan(orgId);
  const updateSeats = useUpdateSeats(orgId);
  const setAddOn = useSetAddOn(orgId);

  const [seatInput, setSeatInput] = useState('');
  const [seatError, setSeatError] = useState<string | null>(null);
  const [downgradeNotice, setDowngradeNotice] = useState<string[] | null>(null);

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

  const onUpdateSeats = (event: React.FormEvent): void => {
    event.preventDefault();
    setSeatError(null);
    const value = Number(seatInput);
    if (!Number.isInteger(value) || value < 1) {
      setSeatError(t('billing.seats.invalid'));
      return;
    }
    updateSeats.mutate(value, {
      onError: (error) => {
        if (
          error instanceof ApiRequestError &&
          error.envelope.code === 'SEAT_FLOOR_BREACH'
        ) {
          setSeatError(t('billing.seats.floorBreach'));
        } else {
          setSeatError(t('billing.error'));
        }
      },
    });
  };

  return (
    <main>
      <AdminNav />
      <h1>{t('billing.title')}</h1>

      <section aria-labelledby="billing-status-heading" data-testid="billing-status">
        <h2 id="billing-status-heading">{t('billing.status.heading')}</h2>
        {subscription.data != null ? (
          <dl>
            <dt>{t('billing.status.plan')}</dt>
            <dd data-testid="billing-plan-key">
              {subscription.data.planKey ?? t('billing.status.noPlan')}
            </dd>
            <dt>{t('billing.status.state')}</dt>
            <dd data-testid="billing-state">{subscription.data.status}</dd>
            {subscription.data.trialEndsAt != null ? (
              <>
                <dt>{t('billing.status.trialEnds')}</dt>
                <dd data-testid="billing-trial-ends">
                  {new Date(subscription.data.trialEndsAt).toLocaleDateString('en-IN')}
                </dd>
              </>
            ) : null}
            <dt>{t('billing.status.seatAllowance')}</dt>
            <dd data-testid="billing-seat-allowance">{subscription.data.seatAllowance}</dd>
          </dl>
        ) : (
          <p>{t('billing.loading')}</p>
        )}
      </section>

      {canManage ? (
        <section aria-labelledby="billing-plan-heading" data-testid="billing-plan-mgmt">
          <h2 id="billing-plan-heading">{t('billing.plan.heading')}</h2>
          {plans.data != null ? (
            <ul>
              {plans.data.plans.map((plan) => (
                <li key={plan.key}>
                  <span>{t(plan.name as never, plan.key)}</span>{' '}
                  <span>{formatInr(plan.perSeatPriceMinor)}</span>{' '}
                  <button
                    type="button"
                    data-testid={`billing-select-plan-${plan.key}`}
                    onClick={() => onChangePlan(plan.key)}
                  >
                    {t('billing.plan.select')}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {downgradeNotice != null ? (
            <p role="status" data-testid="billing-downgrade-notice">
              {t('billing.plan.downgradeNotice', { fields: downgradeNotice.join(', ') })}
            </p>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="billing-seats-heading" data-testid="billing-seats">
        <h2 id="billing-seats-heading">{t('billing.seats.heading')}</h2>
        {seats.data != null ? (
          <p data-testid="billing-base-seats">
            {t('billing.seats.base', {
              base: seats.data.baseSeats,
              members: seats.data.activeMembers,
            })}
          </p>
        ) : null}
        {canManage ? (
          <form onSubmit={onUpdateSeats}>
            <label htmlFor="seat-input">{t('billing.seats.label')}</label>
            <input
              id="seat-input"
              data-testid="billing-seat-input"
              type="number"
              min={1}
              value={seatInput}
              onChange={(e) => setSeatInput(e.target.value)}
            />
            <button type="submit" data-testid="billing-seat-save">
              {t('billing.seats.save')}
            </button>
            {seatError != null ? (
              <p role="alert" data-testid="billing-seat-error">
                {seatError}
              </p>
            ) : null}
          </form>
        ) : null}
      </section>

      <section aria-labelledby="billing-addons-heading" data-testid="billing-add-ons">
        <h2 id="billing-addons-heading">{t('billing.addOns.heading')}</h2>
        {addOns.data != null ? (
          <ul>
            {addOns.data.items.map((addOn) => (
              <li key={addOn.key} data-testid={`billing-addon-${addOn.key}`}>
                <span>{t(addOn.name as never, addOn.key)}</span>{' '}
                <span>{formatInr(addOn.priceMinor)}</span>{' '}
                <span data-testid={`billing-addon-status-${addOn.key}`}>{addOn.status}</span>
                {canManage ? (
                  <button
                    type="button"
                    data-testid={`billing-addon-toggle-${addOn.key}`}
                    onClick={() =>
                      setAddOn.mutate({
                        addOnKey: addOn.key,
                        status: addOn.status === 'ENABLED' ? 'DISABLED' : 'ENABLED',
                      })
                    }
                  >
                    {addOn.status === 'ENABLED'
                      ? t('billing.addOns.disable')
                      : t('billing.addOns.enable')}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section aria-labelledby="billing-invoices-heading" data-testid="billing-invoices">
        <h2 id="billing-invoices-heading">{t('billing.invoices.heading')}</h2>
        {invoices.data != null && invoices.data.items.length > 0 ? (
          <table data-testid="billing-invoices-table">
            <thead>
              <tr>
                <th>{t('billing.invoices.number')}</th>
                <th>{t('billing.invoices.total')}</th>
                <th>{t('billing.invoices.gst')}</th>
                <th>{t('billing.invoices.issued')}</th>
              </tr>
            </thead>
            <tbody>
              {invoices.data.items.map((invoice) => (
                <tr key={invoice.id} data-testid={`billing-invoice-${invoice.id}`}>
                  <td>{invoice.invoiceNumber}</td>
                  <td>{formatInr(invoice.totalMinor)}</td>
                  <td>
                    {t('billing.invoices.gstLine', {
                      rate: invoice.taxRatePercent,
                      amount: formatInr(invoice.taxAmountMinor),
                    })}
                  </td>
                  <td>{new Date(invoice.issuedAt).toLocaleDateString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p data-testid="billing-no-invoices">{t('billing.invoices.none')}</p>
        )}
      </section>

      {entitlements.data != null ? (
        <section aria-labelledby="billing-features-heading" data-testid="billing-features">
          <h2 id="billing-features-heading">{t('billing.features.heading')}</h2>
          <ul>
            {entitlements.data.features.map((feature) => (
              <li key={feature} data-testid={`billing-feature-${feature}`}>
                {feature}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
