import { isApiError, type PlanTier } from '@repo/novaflow-api-client';
import { buildBillingView } from '@repo/view-blocks';
import { useState } from 'react';

import { useBilling, useCancelSubscription, useChangePlan, useSubscribe } from '../hooks/use-billing';
import { useSession } from '../lib/runtime-context';
import { button, theme } from '../theme';

const secondaryButton = { ...button, background: theme.panel, color: theme.text };

const BILLING_ROLES = ['org_owner', 'super_admin'];
const TIERS: PlanTier[] = ['free', 'pro', 'business', 'enterprise'];

/**
 * 060 T037 — billing page (US1). Shows plan/status/renewal/seats; subscribe/change/cancel affordances
 * are role-gated (server is the authority — these are UI affordances only, Art. III). Errors render a
 * banner, never a blank screen (Art. IX).
 */
export function BillingPage() {
  const role = useSession((s) => s.auth?.role ?? 'guest');
  const canManage = BILLING_ROLES.includes(role);
  const billing = useBilling();
  const subscribe = useSubscribe();
  const changePlan = useChangePlan();
  const cancel = useCancelSubscription();
  const [tier, setTier] = useState<PlanTier>('pro');
  const [error, setError] = useState<string | null>(null);

  if (billing.isLoading) return <div style={{ padding: 16 }}>Loading billing…</div>;
  if (billing.error) return <div role="alert" style={{ padding: 16, color: theme.danger }}>Failed to load billing.</div>;
  if (!billing.data) return null;

  const view = buildBillingView(billing.data);
  const run = (p: Promise<unknown>) => {
    setError(null);
    p.catch((err) => setError(isApiError(err) ? `${err.code}: ${err.message}` : 'Request failed'));
  };

  return (
    <div style={{ padding: 16, maxWidth: 640 }}>
      <h1>Billing</h1>
      {error && <div role="alert" style={{ color: theme.danger, marginBottom: 12 }}>{error}</div>}
      <dl>
        <dt>Plan</dt>
        <dd data-testid="plan-tier">{view.planTier}</dd>
        <dt>Status</dt>
        <dd data-testid="plan-status">{view.status}{view.isPastDue ? ' (past due — update payment)' : ''}</dd>
        <dt>Renewal</dt>
        <dd>{view.renewal ?? '—'}</dd>
        <dt>Seats</dt>
        <dd data-testid="seats">{view.seatsInUse} in use / {view.seatsPurchased} purchased</dd>
      </dl>

      {canManage ? (
        <div style={{ marginTop: 16 }}>
          <label>
            Plan{' '}
            <select value={tier} onChange={(e) => setTier(e.target.value as PlanTier)}>
              {TIERS.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>{' '}
          {view.isPaid ? (
            <button style={button} onClick={() => run(changePlan.mutateAsync({ planTier: tier }))}>Change plan</button>
          ) : (
            <button style={button} onClick={() => run(subscribe.mutateAsync({ planTier: tier }))}>Subscribe</button>
          )}{' '}
          {view.isPaid && <button style={secondaryButton} onClick={() => run(cancel.mutateAsync())}>Cancel</button>}
        </div>
      ) : (
        <p style={{ color: theme.muted }}>Only a billing administrator can change the plan.</p>
      )}
    </div>
  );
}
