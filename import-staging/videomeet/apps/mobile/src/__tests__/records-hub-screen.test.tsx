import { fireEvent, screen } from '@testing-library/react-native';
import { renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Features 010 + 013 — the Records-hub landing screen. The hub gates entry into
 * the role-gated session files / the member's own attendance behind a
 * meeting/session context, exposes the public certificate-verify always, and
 * shows the practitioner attendance-report link only for a signed-in member with
 * an org. Covers: the no-context hint + disabled nav buttons; entering ids
 * enables + routes Files / MyAttendance with the trimmed ids; verify routes
 * without context; the report link is hidden without a membership and routes
 * when present.
 */

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ navigate: mockNavigate }),
  };
});

import { RecordsHubScreen } from '../screens/records/records-hub-screen';

function signInOrg() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'HOST' },
  });
}

afterEach(() => {
  mockNavigate.mockReset();
  clearSession();
});

it('shows the no-context hint and disables the context buttons', () => {
  renderWithProviders(<RecordsHubScreen />);

  expect(
    screen.getByText('Open a session to see its files and attendance.'),
  ).toBeTruthy();

  const filesButton = screen.getByRole('button', { name: 'Session files' });
  expect(filesButton.props.accessibilityState.disabled).toBe(true);
  const attendanceButton = screen.getByRole('button', { name: 'My attendance' });
  expect(attendanceButton.props.accessibilityState.disabled).toBe(true);

  // Pressing a disabled context button does not navigate.
  fireEvent.press(filesButton);
  expect(mockNavigate).not.toHaveBeenCalled();
});

it('routes to Files with the trimmed meeting id once entered', () => {
  renderWithProviders(<RecordsHubScreen />);

  fireEvent.changeText(screen.getByLabelText('Meeting id'), '  m1  ');
  fireEvent.press(screen.getByRole('button', { name: 'Session files' }));

  expect(mockNavigate).toHaveBeenCalledWith('Files', { meetingId: 'm1' });
});

it('routes to MyAttendance with the trimmed session id once entered', () => {
  renderWithProviders(<RecordsHubScreen />);

  fireEvent.changeText(screen.getByLabelText('Session id'), '  s1  ');
  fireEvent.press(screen.getByRole('button', { name: 'My attendance' }));

  expect(mockNavigate).toHaveBeenCalledWith('MyAttendance', {
    mediaSessionId: 's1',
  });
});

it('routes to the certificate verify screen without a context', () => {
  renderWithProviders(<RecordsHubScreen />);

  fireEvent.press(screen.getByRole('button', { name: 'Verify a certificate' }));

  expect(mockNavigate).toHaveBeenCalledWith('CertificateVerify');
});

it('hides the practitioner report link without a membership', () => {
  renderWithProviders(<RecordsHubScreen />);

  expect(
    screen.queryByRole('button', {
      name: 'Attendance report (practitioner)',
    }),
  ).toBeNull();
});

it('routes to the attendance report for a signed-in member', () => {
  signInOrg();
  renderWithProviders(<RecordsHubScreen />);

  fireEvent.press(
    screen.getByRole('button', { name: 'Attendance report (practitioner)' }),
  );

  expect(mockNavigate).toHaveBeenCalledWith('AttendanceReport');
});
