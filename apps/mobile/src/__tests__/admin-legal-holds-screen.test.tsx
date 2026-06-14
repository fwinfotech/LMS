import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 014 — the legal-hold register. Covers: a hold renders with status as TEXT,
 * placing a hold (POST issued with scope), and a typed 409 (double-lift conflict).
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

import { AdminLegalHoldsScreen } from '../screens/admin/legal-holds-screen';

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'OWNER' },
  });
}

function hold(over: Record<string, unknown> = {}) {
  return {
    id: 'h1',
    dataClass: 'RECORDING',
    scopeType: 'SESSION',
    scopeId: 's1',
    status: 'ACTIVE',
    reason: 'Litigation',
    placedByAccountId: 'a1',
    placedAt: '2026-06-01T10:00:00.000Z',
    liftedByAccountId: null,
    liftedAt: null,
    ...over,
  };
}

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  clearSession();
});

it('renders a hold with status text and places a new hold', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [hold()], nextCursor: null }));
  mockPost.mockResolvedValue(ok(hold({ id: 'h2', scopeId: 's2' })));

  renderWithProviders(<AdminLegalHoldsScreen />);

  expect(await screen.findByTestId('legal-hold-status-h1')).toHaveTextContent(
    'Active',
  );

  fireEvent.changeText(screen.getByLabelText('Scope id'), 's2');
  fireEvent.press(screen.getByRole('button', { name: 'Place hold' }));

  await waitFor(() =>
    expect(mockPost).toHaveBeenCalledWith(
      '/orgs/{orgId}/admin/legal-holds',
      expect.objectContaining({
        body: expect.objectContaining({ scopeId: 's2', scopeType: 'SESSION' }),
      }),
    ),
  );
});

it('surfaces a typed 409 when lifting a non-active hold', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [hold()], nextCursor: null }));
  mockPost.mockResolvedValue(fail(409, 'LEGAL_HOLD_CONFLICT'));

  renderWithProviders(<AdminLegalHoldsScreen />);

  fireEvent.press(await screen.findByTestId('legal-hold-lift-h1'));

  await waitFor(() =>
    expect(screen.getByText(/LEGAL_HOLD_CONFLICT/)).toBeTruthy(),
  );
});
