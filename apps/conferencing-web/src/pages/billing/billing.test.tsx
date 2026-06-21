import type { components } from '@repo/conferencing-api-client';
import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { BillingPage } from './index';

/**
 * Feature 015 — the owner self-serve billing surface (US1/US4/US6). RTL + typed MSW:
 * renders plan/seat/add-on/invoice surfaces over the generated client; INR/GST formatting;
 * surfaces a seat-floor 409; a11y (labeled forms).
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

const subscription: components['schemas']['SubscriptionViewDto'] = {
  planKey: 'therapy_pro',
  status: 'ACTIVE',
  seats: 5,
  seatAllowance: 7,
  activeMembers: 4,
  trialEndsAt: null,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  pastDueSince: null,
  hasPaymentMethod: true,
  paymentMethodHint: { brand: 'visa', last4: '4242' },
};

const seats: components['schemas']['SeatsViewDto'] = {
  baseSeats: 5,
  seatAllowance: 7,
  activeMembers: 4,
  grants: [],
};

const addOns: components['schemas']['AddOnsListDto'] = {
  items: [
    {
      key: 'compliance_pack',
      name: 'billing.addon.compliance.name',
      priceMinor: 49900,
      status: 'DISABLED',
      features: ['compliance_pack'],
    },
  ],
};

const invoices: components['schemas']['InvoiceListDto'] = {
  items: [
    {
      id: 'a1f054a0-0000-4000-8000-000000000099',
      invoiceNumber: 'INV-2026-000123',
      status: 'ISSUED',
      periodStart: '2026-06-01T00:00:00.000Z',
      periodEnd: '2026-06-30T23:59:59.999Z',
      currency: 'INR',
      subtotalMinor: 499500,
      taxRatePercent: 18,
      taxAmountMinor: 89910,
      totalMinor: 589410,
      gstin: null,
      placeOfSupply: null,
      isInterState: false,
      cgstMinor: 44955,
      sgstMinor: 44955,
      igstMinor: 0,
      supplierGstin: null,
      supplierStateCode: null,
      placeOfSupplyStateCode: null,
      financialYear: 'FY2026-27',
      issuedAt: '2026-06-01T00:05:00.000Z',
    },
  ],
  nextCursor: null,
};

const plans: components['schemas']['PlanCatalogDto'] = {
  currency: 'INR',
  plans: [
    {
      key: 'therapy_pro',
      name: 'billing.plan.therapyPro.name',
      description: null,
      vertical: 'therapy',
      interval: 'MONTH',
      perSeatPriceMinor: 99900,
      flatPriceMinor: 0,
      baseSeats: 5,
      entitlements: { limits: {}, features: ['recording'] },
    },
  ],
  addOns: [],
};

function readHandlers() {
  return [
    http.get('/orgs/{orgId}/billing/subscription', ({ response }) =>
      response(200).json(subscription),
    ),
    http.get('/orgs/{orgId}/billing/seats', ({ response }) => response(200).json(seats)),
    http.get('/orgs/{orgId}/billing/add-ons', ({ response }) => response(200).json(addOns)),
    http.get('/orgs/{orgId}/billing/invoices', ({ response }) => response(200).json(invoices)),
    http.get('/billing/plans', ({ response }) => response(200).json(plans)),
  ];
}

it('renders the owner self-serve surfaces (status, plan, seats, add-ons, invoices)', async () => {
  signIn('OWNER');
  server.use(...readHandlers());
  renderPage(<BillingPage />, { route: '/billing' });

  expect(await screen.findByTestId('billing-status')).toBeInTheDocument();
  expect(await screen.findByTestId('billing-plan-mgmt')).toBeInTheDocument();
  expect(screen.getByTestId('billing-seats')).toBeInTheDocument();
  expect(screen.getByTestId('billing-add-ons')).toBeInTheDocument();
  const table = await screen.findByTestId('billing-invoices-table');
  expect(table.textContent).toContain('5,894.10'); // INR formatting
  expect(table.textContent).toContain('18%'); // GST
});

it('surfaces a seat-floor 409 with the localized explanation', async () => {
  signIn('OWNER');
  server.use(
    ...readHandlers(),
    http.put('/orgs/{orgId}/billing/seats', () => apiError(409, 'SEAT_FLOOR_BREACH')),
  );
  renderPage(<BillingPage />, { route: '/billing' });
  await screen.findByTestId('billing-seats');

  fireEvent.change(screen.getByTestId('billing-seat-input'), { target: { value: '1' } });
  fireEvent.click(screen.getByTestId('billing-seat-save'));

  await waitFor(() =>
    expect(screen.getByTestId('billing-seat-error')).toHaveTextContent(
      'Cannot reduce below the active member count',
    ),
  );
});
