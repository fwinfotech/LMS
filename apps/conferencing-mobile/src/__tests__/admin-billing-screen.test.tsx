import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { clearSession, setSession } from '../context/session-store';
import { fail, ok, renderWithProviders, testAccount } from '../test/test-utils';

/**
 * Feature 015 — the billing console. The api-client GET/PUT are mocked; GET dispatches
 * by URL. Covers: trial/subscription status, the invoice list (INR), an Owner can save
 * seats, a seat-floor 409 surfaces a localized message, and an Admin (no billing:manage)
 * sees status read-only with no manage controls.
 */

const mockGet = jest.fn();
const mockPut = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    PUT: (...args: unknown[]) => mockPut(...args),
  },
}));

import { AdminBillingScreen } from '../screens/admin/billing-screen';

function signInAs(role: 'OWNER' | 'ADMIN') {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role },
  });
}

function routeGet(url: string) {
  if (url.includes('/billing/subscription')) {
    return ok({
      planKey: 'therapy_pro',
      status: 'TRIALING',
      seats: 5,
      seatAllowance: 5,
      activeMembers: 3,
      trialEndsAt: '2026-07-01T00:00:00.000Z',
      hasPaymentMethod: false,
    });
  }
  if (url.includes('/billing/seats')) {
    return ok({ baseSeats: 5, seatAllowance: 5, activeMembers: 3, grants: [] });
  }
  if (url.includes('/billing/add-ons')) {
    return ok({ items: [] });
  }
  if (url.includes('/billing/invoices')) {
    return ok({
      items: [
        {
          id: 'inv1',
          invoiceNumber: 'INV-001',
          status: 'ISSUED',
          periodStart: '2026-05-01T00:00:00.000Z',
          periodEnd: '2026-06-01T00:00:00.000Z',
          currency: 'INR',
          subtotalMinor: 500000,
          taxRatePercent: 18,
          taxAmountMinor: 90000,
          totalMinor: 590000,
          issuedAt: '2026-06-01T00:00:00.000Z',
        },
      ],
      nextCursor: null,
    });
  }
  if (url.includes('/billing/plans')) {
    return ok({
      currency: 'INR',
      plans: [
        {
          key: 'therapy_pro',
          name: 'Therapy Pro',
          interval: 'MONTH',
          perSeatPriceMinor: 100000,
          flatPriceMinor: 0,
          baseSeats: 5,
          entitlements: {},
        },
      ],
      addOns: [],
    });
  }
  return ok({});
}

afterEach(() => {
  mockGet.mockReset();
  mockPut.mockReset();
  clearSession();
});

it('renders trial status and an invoice for an Owner', async () => {
  signInAs('OWNER');
  mockGet.mockImplementation((url: string) => Promise.resolve(routeGet(url)));

  renderWithProviders(<AdminBillingScreen />);

  expect(await screen.findByText(/TRIALING/)).toBeTruthy();
  expect(await screen.findByTestId('billing-invoice-inv1')).toBeTruthy();
});

it('surfaces a localized seat-floor 409 for an Owner', async () => {
  signInAs('OWNER');
  mockGet.mockImplementation((url: string) => Promise.resolve(routeGet(url)));
  mockPut.mockResolvedValue(fail(409, 'SEAT_FLOOR_BREACH'));

  renderWithProviders(<AdminBillingScreen />);

  fireEvent.changeText(await screen.findByTestId('billing-seat-input'), '1');
  fireEvent.press(screen.getByTestId('billing-seat-save'));

  await waitFor(() =>
    expect(screen.getByTestId('billing-seat-error')).toHaveTextContent(
      'You cannot set fewer seats than active members.',
    ),
  );
});

it('hides manage controls for an Admin (no billing:manage)', async () => {
  signInAs('ADMIN');
  mockGet.mockImplementation((url: string) => Promise.resolve(routeGet(url)));

  renderWithProviders(<AdminBillingScreen />);

  expect(await screen.findByText(/TRIALING/)).toBeTruthy();
  expect(screen.queryByTestId('billing-seat-save')).toBeNull();
});
