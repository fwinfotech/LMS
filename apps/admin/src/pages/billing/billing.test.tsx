import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  apiError,
  http,
  server,
  testAccount,
  testAddOnsList,
  testEntitlementsView,
  testInvoiceList,
  testPlanCatalog,
  testSeatsView,
  testSubscriptionView,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import i18n from '../../i18n';
import { clearSession, setSession } from '../../hooks/use-auth';
import { BillingPage } from './index';

/**
 * Feature 015 — the populated billing console seam (US7, SC-014/SC-015): renders plan/seat
 * management + trial status + add-on toggles + invoice list/download (not a placeholder);
 * a seat-floor 409 shows a localized explanation; INR/GST formatting present; the page
 * reflects an applied-webhook state via the contract-typed mock layer.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  void i18n.changeLanguage('en');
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

function readHandlers(overrides: { subscription?: ReturnType<typeof testSubscriptionView> } = {}) {
  return [
    http.get('/orgs/{orgId}/billing/subscription', ({ response }) =>
      response(200).json(overrides.subscription ?? testSubscriptionView()),
    ),
    http.get('/orgs/{orgId}/billing/seats', ({ response }) =>
      response(200).json(testSeatsView()),
    ),
    http.get('/orgs/{orgId}/billing/add-ons', ({ response }) =>
      response(200).json(testAddOnsList()),
    ),
    http.get('/orgs/{orgId}/billing/invoices', ({ response }) =>
      response(200).json(testInvoiceList()),
    ),
    http.get('/orgs/{orgId}/billing/entitlements', ({ response }) =>
      response(200).json(testEntitlementsView()),
    ),
    http.get('/billing/plans', ({ response }) => response(200).json(testPlanCatalog())),
  ];
}

it('renders the populated seam: status, plan mgmt, seats, add-ons, invoices (not a placeholder)', async () => {
  signIn('OWNER');
  server.use(...readHandlers());
  renderPage(<BillingPage />, { route: '/billing' });

  expect(await screen.findByTestId('billing-status')).toBeInTheDocument();
  expect(screen.queryByTestId('billing-placeholder')).not.toBeInTheDocument();
  expect(await screen.findByTestId('billing-plan-mgmt')).toBeInTheDocument();
  expect(screen.getByTestId('billing-seats')).toBeInTheDocument();
  expect(screen.getByTestId('billing-add-ons')).toBeInTheDocument();
  expect(await screen.findByTestId('billing-invoices-table')).toBeInTheDocument();
});

it('formats INR currency + GST on invoices', async () => {
  signIn('OWNER');
  server.use(...readHandlers());
  renderPage(<BillingPage />, { route: '/billing' });
  const table = await screen.findByTestId('billing-invoices-table');
  // ₹5,894.10 total + the GST line (18%).
  expect(table.textContent).toContain('5,894.10');
  expect(table.textContent).toContain('18%');
});

it('surfaces a seat-floor 409 with the localized explanation', async () => {
  signIn('OWNER');
  server.use(
    ...readHandlers(),
    http.put('/orgs/{orgId}/billing/seats', () =>
      apiError(409, 'SEAT_FLOOR_BREACH'),
    ),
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

it('reflects an applied-webhook state (ACTIVE subscription) from the contract mock', async () => {
  signIn('OWNER');
  server.use(...readHandlers({ subscription: testSubscriptionView({ status: 'ACTIVE' }) }));
  renderPage(<BillingPage />, { route: '/billing' });
  expect(await screen.findByTestId('billing-state')).toHaveTextContent('ACTIVE');
});

it('hides management controls for a read-only Auditor (no plan/seat forms)', async () => {
  signIn('AUDITOR');
  server.use(...readHandlers());
  renderPage(<BillingPage />, { route: '/billing' });
  expect(await screen.findByTestId('billing-status')).toBeInTheDocument();
  expect(screen.queryByTestId('billing-plan-mgmt')).not.toBeInTheDocument();
  expect(screen.queryByTestId('billing-seat-input')).not.toBeInTheDocument();
});
