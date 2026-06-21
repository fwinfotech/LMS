import { screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 014 — the org dashboard. The api-client GET is mocked at the boundary and
 * dispatches by URL (dashboard vs compliance). Covers: the usage counts, the health
 * band + checklist (status as TEXT), the recent-activity slice, and a typed 403.
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

import { AdminDashboardScreen } from '../screens/admin/dashboard-screen';

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'ADMIN' },
  });
}

function routeGet(url: string) {
  if (url.includes('/admin/compliance')) {
    return ok({
      health: { score: 82, band: 'GOOD', contributors: [] },
      checklist: {
        items: [
          {
            id: 'mfa-coverage',
            status: 'ATTENTION',
            explanationKey: 'compliance.mfa',
            remediationSection: 'settings/security',
          },
        ],
        summary: { pass: 4, attention: 1 },
      },
    });
  }
  return ok({
    counts: {
      members: 12,
      upcomingMeetings: 3,
      activeMeetings: 1,
      recordings: 7,
      openComplianceItems: 1,
    },
    recentActivity: [
      {
        id: 'e1',
        sequence: 100,
        action: 'meeting.created',
        actor: { type: 'ACCOUNT', kind: 'member', displayName: 'Asha' },
        target: null,
        oldValue: null,
        newValue: null,
        correlationId: 'c1',
        createdAt: '2026-06-10T10:00:00.000Z',
      },
    ],
    health: { score: 82, band: 'GOOD' },
    checklistSummary: { pass: 4, attention: 1 },
  });
}

afterEach(() => {
  mockGet.mockReset();
  clearSession();
});

it('renders counts, health band, and checklist status as text', async () => {
  signIn();
  mockGet.mockImplementation((url: string) => Promise.resolve(routeGet(url)));

  renderWithProviders(<AdminDashboardScreen />);

  expect(await screen.findByText('Members: 12')).toBeTruthy();
  expect(screen.getByText(/Good/)).toBeTruthy();
  expect(screen.getByText('Needs attention')).toBeTruthy();
  expect(screen.getByText('meeting.created')).toBeTruthy();
});

it('surfaces a typed 403 by code', async () => {
  signIn();
  mockGet.mockResolvedValue(fail(403, 'ORG_SETTINGS_READ_FORBIDDEN'));

  renderWithProviders(<AdminDashboardScreen />);

  await waitFor(() =>
    expect(
      screen.getAllByText(/ORG_SETTINGS_READ_FORBIDDEN/).length,
    ).toBeGreaterThan(0),
  );
});
