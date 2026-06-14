import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 009 — the audit explorer. Covers: events render with sequence + actor kind
 * as TEXT (guests distinguished), tapping a session-target event routes to its
 * timeline, applying a filter re-queries, and a typed 403.
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return { ...actual, useNavigation: () => ({ navigate: mockNavigate }) };
});

import { AdminAuditScreen } from '../screens/admin/audit-screen';

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'AUDITOR' },
  });
}

function event(over: Record<string, unknown> = {}) {
  return {
    id: 'e1',
    sequence: 42,
    action: 'lobby.admitted',
    actor: { type: 'GUEST', kind: 'guest', displayName: 'Guest A' },
    target: { type: 'session', id: 's1' },
    oldValue: null,
    newValue: null,
    correlationId: 'c1',
    createdAt: '2026-06-10T10:00:00.000Z',
    ...over,
  };
}

afterEach(() => {
  mockGet.mockReset();
  mockNavigate.mockReset();
  clearSession();
});

it('renders an event with sequence and guest actor kind, and opens its timeline', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [event()], nextCursor: null }));

  renderWithProviders(<AdminAuditScreen />);

  expect(await screen.findByText('#42 · lobby.admitted')).toBeTruthy();
  expect(screen.getByText(/Guest/)).toBeTruthy();

  fireEvent.press(screen.getByTestId('audit-event-e1'));
  expect(mockNavigate).toHaveBeenCalledWith('AdminAuditTimeline', {
    sessionRef: 's1',
  });
});

it('re-queries when filters are applied', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [], nextCursor: null }));

  renderWithProviders(<AdminAuditScreen />);

  await screen.findByText('No events match these filters.');
  fireEvent.changeText(screen.getByLabelText('Action'), 'meeting.created');
  fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));

  await waitFor(() => {
    const lastCall = mockGet.mock.calls.at(-1);
    expect(lastCall?.[1].params.query.action).toEqual(['meeting.created']);
  });
});

it('surfaces a typed 403 by code', async () => {
  signIn();
  mockGet.mockResolvedValue(fail(403, 'AUDIT_READ_FORBIDDEN'));

  renderWithProviders(<AdminAuditScreen />);

  await waitFor(() =>
    expect(screen.getByText(/AUDIT_READ_FORBIDDEN/)).toBeTruthy(),
  );
});
