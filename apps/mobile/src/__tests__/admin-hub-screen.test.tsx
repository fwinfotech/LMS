import { fireEvent, screen } from '@testing-library/react-native';
import { renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Batch D — the Admin hub. Covers role gating (billing link hidden for a non-finance
 * role; shown for Owner), the read-only note for Auditor, and navigation to a
 * surface. The api-client is not needed (the hub reads only the in-memory session).
 */

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return { ...actual, useNavigation: () => ({ navigate: mockNavigate }) };
});

import { AdminHubScreen } from '../screens/admin/admin-hub-screen';

function signInAs(role: 'OWNER' | 'ADMIN' | 'AUDITOR' | 'HOST' | 'PARTICIPANT') {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role },
  });
}

afterEach(() => {
  mockNavigate.mockReset();
  clearSession();
});

it('shows the billing link for an Owner and routes to the dashboard', () => {
  signInAs('OWNER');
  renderWithProviders(<AdminHubScreen />);

  expect(screen.getByRole('button', { name: 'Billing' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Org dashboard' }));
  expect(mockNavigate).toHaveBeenCalledWith('AdminDashboard');
});

it('hides the billing link for a HOST (no billing:read)', () => {
  // HOST holds analytics:read (so the hub still opens) but NOT billing:read.
  signInAs('HOST');
  renderWithProviders(<AdminHubScreen />);

  expect(screen.queryByText('Billing')).toBeNull();
  // Non-billing surfaces are still present.
  expect(screen.getByText('Analytics')).toBeTruthy();
});

it('shows the read-only note for an Auditor', () => {
  signInAs('AUDITOR');
  renderWithProviders(<AdminHubScreen />);

  expect(
    screen.getByText('Your role has read-only access to admin surfaces.'),
  ).toBeTruthy();
});
