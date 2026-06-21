import { fireEvent, screen } from '@testing-library/react-native';

import { clearSession, setSession } from '../context/session-store';
import { ok, renderWithProviders, testAccount } from '../test/test-utils';

/**
 * Feature 018 — the analytics dashboards. The accessible data table is the source of
 * truth on mobile. Covers: usage renders the table + a suppressed point shown as TEXT
 * (never a number); the revenue tab is shown only for a billing-reading role (HOST has
 * analytics:read but NOT billing:read → no revenue tab).
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

import { AdminAnalyticsScreen } from '../screens/admin/analytics-screen';

function signInAs(role: 'OWNER' | 'HOST') {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role },
  });
}

function report() {
  return ok({
    asOf: '2026-06-12T10:00:00.000Z',
    freshnessWindowSeconds: 900,
    timezone: 'Asia/Kolkata',
    range: { from: '2026-05-13', to: '2026-06-12' },
    grouping: 'org',
    series: [
      {
        metricKey: 'meeting.held',
        dimension: '_all',
        points: [
          { date: '2026-06-10', value: 12 },
          { date: '2026-06-11', suppressed: true },
        ],
      },
    ],
    totals: [{ metricKey: 'meeting.held', value: 12 }],
  });
}

afterEach(() => {
  mockGet.mockReset();
  clearSession();
});

it('renders the usage data table with a suppressed point as text', async () => {
  signInAs('OWNER');
  mockGet.mockResolvedValue(report());

  renderWithProviders(<AdminAnalyticsScreen />);

  expect(await screen.findByText('2026-06-10')).toBeTruthy();
  expect(screen.getAllByText('Not enough data').length).toBeGreaterThan(0);
});

it('hides the revenue tab for a HOST (analytics:read but not billing:read)', async () => {
  signInAs('HOST');
  mockGet.mockResolvedValue(report());

  renderWithProviders(<AdminAnalyticsScreen />);

  await screen.findByText('2026-06-10');
  expect(screen.queryByTestId('analytics-tab-revenue')).toBeNull();
  // Usage and vertical tabs are present.
  expect(screen.getByTestId('analytics-tab-usage')).toBeTruthy();
});

it('refetches when the date range preset changes', async () => {
  signInAs('OWNER');
  mockGet.mockResolvedValue(report());

  renderWithProviders(<AdminAnalyticsScreen />);

  await screen.findByText('2026-06-10');
  fireEvent.press(screen.getByTestId('analytics-range-last7'));

  // A re-render issues another GET with the new preset.
  const lastCall = mockGet.mock.calls.at(-1);
  expect(lastCall?.[1].params.query.preset).toBe('last7');
});
