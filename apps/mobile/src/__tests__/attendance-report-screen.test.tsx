import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 013 — the practitioner attendance report (US2, read-only). The
 * api-client is mocked at the boundary. Covers: the report renders each row with
 * the participant + credited minutes + verdict as TEXT; applying a date-range
 * filter re-queries; a typed 403 surfaces by code; the not-signed-in prompt.
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

import { AttendanceReportScreen } from '../screens/records/attendance-report-screen';

function row(over: Record<string, unknown> = {}) {
  return {
    recordId: 'r1',
    meetingId: 'm1',
    mediaSessionId: 's1',
    subject: { type: 'ACCOUNT', accountId: 'a2', guestId: null, displayName: 'Priya' },
    creditedMinutes: 30,
    breakoutMinutes: 0,
    firstJoinAt: null,
    lastLeaveAt: null,
    lateJoin: false,
    earlyLeave: false,
    effectiveLengthMinutes: 30,
    effectiveLengthBasis: 'ACTUAL',
    derivedVerdict: 'PRESENT',
    effectiveVerdict: 'PRESENT',
    overridden: false,
    override: null,
    participationScore: null,
    scoreInputs: null,
    certificate: null,
    ...over,
  };
}

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'HOST' },
  });
}

afterEach(() => {
  mockGet.mockReset();
  clearSession();
});

it('renders the report rows with verdict as text', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [row()], nextCursor: null }));

  renderWithProviders(<AttendanceReportScreen />);

  expect(await screen.findByText('Priya')).toBeTruthy();
  expect(screen.getByText(/Present/)).toBeTruthy();
});

it('re-queries when a date-range filter is applied', async () => {
  signIn();
  mockGet.mockResolvedValue(ok({ items: [], nextCursor: null }));

  renderWithProviders(<AttendanceReportScreen />);

  await waitFor(() => expect(mockGet).toHaveBeenCalled());
  const initialCalls = mockGet.mock.calls.length;

  fireEvent.changeText(screen.getByLabelText('From (YYYY-MM-DD)'), '2026-06-01');
  fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));

  await waitFor(() =>
    expect(mockGet.mock.calls.length).toBeGreaterThan(initialCalls),
  );
  const lastCall = mockGet.mock.calls[mockGet.mock.calls.length - 1];
  const opts = lastCall?.[1] as { params: { query: { from?: string } } };
  expect(opts.params.query.from).toBe('2026-06-01');
});

it('surfaces a typed 403 by code', async () => {
  signIn();
  mockGet.mockResolvedValue(fail(403, 'ATTENDANCE_READ_FORBIDDEN'));

  renderWithProviders(<AttendanceReportScreen />);

  await waitFor(() =>
    expect(screen.getByText(/ATTENDANCE_READ_FORBIDDEN/)).toBeTruthy(),
  );
});

it('prompts to sign in without a membership', () => {
  renderWithProviders(<AttendanceReportScreen />);

  expect(
    screen.getByText('Sign in to view the attendance report.'),
  ).toBeTruthy();
});
