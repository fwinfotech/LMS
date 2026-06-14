import { fireEvent, screen } from '@testing-library/react-native';
import { ok, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 014 — the redacted support-diagnostics view. Covers: the redaction note,
 * component health rendered with status as TEXT, and the session-timeline lookup
 * (GET issued for the entered session ref).
 */

const mockGet = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { GET: (...args: unknown[]) => mockGet(...args) },
}));

import { AdminDiagnosticsScreen } from '../screens/admin/diagnostics-screen';

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'ADMIN' },
  });
}

afterEach(() => {
  mockGet.mockReset();
  clearSession();
});

it('renders the redaction note and component health as text', async () => {
  signIn();
  mockGet.mockResolvedValue(
    ok({
      components: [
        { name: 'sfu', status: 'DEGRADED', detail: 'high latency' },
        { name: 'db', status: 'UP' },
      ],
      checkedAt: '2026-06-12T10:00:00.000Z',
    }),
  );

  renderWithProviders(<AdminDiagnosticsScreen />);

  expect(
    await screen.findByText(
      'Message bodies, files, and media are removed from this view.',
    ),
  ).toBeTruthy();
  expect(
    await screen.findByTestId('diagnostics-status-sfu'),
  ).toHaveTextContent('Degraded');
});

it('loads the redacted session timeline for a session ref', async () => {
  signIn();
  // First GET = health; subsequent GETs = timeline.
  mockGet
    .mockResolvedValueOnce(
      ok({ components: [], checkedAt: '2026-06-12T10:00:00.000Z' }),
    )
    .mockResolvedValue(
      ok({
        session: { sessionRef: 's1' },
        items: [
          {
            id: 'e1',
            sequence: 5,
            action: 'session.started',
            actor: { type: 'SYSTEM', kind: 'system' },
            target: null,
            oldValue: null,
            newValue: null,
            correlationId: 'c1',
            createdAt: '2026-06-12T10:01:00.000Z',
          },
        ],
        nextCursor: null,
      }),
    );

  renderWithProviders(<AdminDiagnosticsScreen />);

  fireEvent.changeText(await screen.findByLabelText('Session id'), 's1');
  fireEvent.press(screen.getByRole('button', { name: 'Load timeline' }));

  expect(await screen.findByText('session.started')).toBeTruthy();
});
