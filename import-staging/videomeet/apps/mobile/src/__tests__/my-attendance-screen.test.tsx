import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderScreenWithParams } from '../test/test-utils';
import { clearGuestToken, storeGuestToken } from '../context/guest-store';

/**
 * Feature 013 — the participant self-view (US1). The api-client is mocked at the
 * boundary. Covers: the own record renders credited minutes + the verdict as TEXT;
 * the certificate routes to the verify screen by its id; a typed 403 surfaces by
 * code; the not-signed-in prompt.
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ navigate: mockNavigate }),
  };
});

import { MyAttendanceScreen } from '../screens/records/my-attendance-screen';

function record(over: Record<string, unknown> = {}) {
  return {
    recordId: 'r1',
    meetingId: 'm1',
    mediaSessionId: 's1',
    subject: { type: 'GUEST', accountId: null, guestId: 'g1', displayName: 'Asha' },
    creditedMinutes: 45,
    breakoutMinutes: 0,
    firstJoinAt: '2026-06-01T10:00:00.000Z',
    lastLeaveAt: '2026-06-01T10:45:00.000Z',
    lateJoin: false,
    earlyLeave: false,
    effectiveLengthMinutes: 50,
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

afterEach(() => {
  mockGet.mockReset();
  mockNavigate.mockReset();
  clearGuestToken();
});

it('renders credited minutes and the verdict as text', async () => {
  storeGuestToken('guest-token');
  mockGet.mockResolvedValue(ok(record()));

  renderScreenWithParams(MyAttendanceScreen, { mediaSessionId: 's1' });

  expect(await screen.findByText('45 min')).toBeTruthy();
  expect(screen.getByText('Present')).toBeTruthy();
});

it('routes to the verify screen with the certificate id', async () => {
  storeGuestToken('guest-token');
  mockGet.mockResolvedValue(
    ok(
      record({
        certificate: {
          id: 'cert-1',
          status: 'ISSUED',
          issuedAt: '2026-06-01T11:00:00.000Z',
        },
      }),
    ),
  );

  renderScreenWithParams(MyAttendanceScreen, { mediaSessionId: 's1' });

  fireEvent.press(await screen.findByRole('button', { name: 'View certificate' }));

  expect(mockNavigate).toHaveBeenCalledWith('CertificateVerify', {
    token: 'cert-1',
  });
});

it('surfaces a typed 403 by code', async () => {
  storeGuestToken('guest-token');
  mockGet.mockResolvedValue(fail(403, 'ATTENDANCE_FORBIDDEN'));

  renderScreenWithParams(MyAttendanceScreen, { mediaSessionId: 's1' });

  await waitFor(() =>
    expect(screen.getByText(/ATTENDANCE_FORBIDDEN/)).toBeTruthy(),
  );
});

it('prompts to join when there is no session token', () => {
  renderScreenWithParams(MyAttendanceScreen, { mediaSessionId: 's1' });

  expect(
    screen.getByText('Join a session to view your attendance.'),
  ).toBeTruthy();
});
