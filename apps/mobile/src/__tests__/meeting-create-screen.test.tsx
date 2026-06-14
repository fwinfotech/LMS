import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, renderWithProviders, testAccount } from '../test/test-utils';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 002 — create-meeting form (RHF + Zod, timezone-aware). A scheduled
 * meeting submits a timezone-aware UTC start and renders the returned shareable
 * links; the empty title surfaces a validation error. The api-client is mocked
 * at the boundary.
 */

const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: { POST: (...args: unknown[]) => mockPost(...args) },
}));

import { MeetingCreateScreen } from '../screens/meetings/meeting-create-screen';
const post = mockPost;

function signIn() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'HOST' },
  });
}

afterEach(() => {
  post.mockReset();
  clearSession();
});

it('creates a scheduled meeting and shows the shareable links', async () => {
  signIn();
  post.mockResolvedValue(
    ok({
      meeting: {
        id: 'm1',
        organizationId: 'org-1',
        type: 'SCHEDULED',
        status: 'SCHEDULED',
        title: 'Intake',
        timezone: 'Asia/Kolkata',
        durationMinutes: 30,
        hostAccountId: 'a1',
        createdByAccountId: 'a1',
        admissionPolicy: 'WAITING_ROOM',
        recordingDefault: false,
        layoutMode: 'grid',
        templateId: null,
        requiredSteps: [],
        recurrence: null,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
        startedAt: null,
        endedAt: null,
        cancelledAt: null,
      },
      occurrences: [],
      joinLinks: [
        {
          id: 'l1',
          role: 'PARTICIPANT',
          meetingId: 'm1',
          occurrenceId: null,
          url: 'https://app/join/participant-token',
          validFrom: '2026-06-01T00:00:00.000Z',
          validUntil: '2026-06-21T00:00:00.000Z',
          revokedAt: null,
        },
      ],
      conflicts: [],
    }),
  );

  renderWithProviders(<MeetingCreateScreen />);

  fireEvent.changeText(screen.getByLabelText('Title'), 'Intake');
  fireEvent.changeText(
    screen.getByLabelText('Start time (local wall-clock)'),
    '2026-06-20T16:00',
  );
  fireEvent.press(screen.getByRole('button', { name: 'Create meeting' }));

  expect(await screen.findByText('Meeting created.')).toBeTruthy();
  expect(
    screen.getByText('https://app/join/participant-token'),
  ).toBeTruthy();
  // The request carried a UTC ISO start (timezone-aware conversion).
  const body = post.mock.calls[0]?.[1]?.body as { startsAt?: string };
  expect(body.startsAt).toMatch(/Z$/);
});

it('blocks submit and announces a validation error when the title is empty', async () => {
  signIn();
  renderWithProviders(<MeetingCreateScreen />);

  // Title left empty; provide a start so only the title fails.
  fireEvent.changeText(
    screen.getByLabelText('Start time (local wall-clock)'),
    '2026-06-20T16:00',
  );
  fireEvent.press(screen.getByRole('button', { name: 'Create meeting' }));

  await waitFor(() =>
    expect(screen.getByText('This field is required.')).toBeTruthy(),
  );
  expect(post).not.toHaveBeenCalled();
});
