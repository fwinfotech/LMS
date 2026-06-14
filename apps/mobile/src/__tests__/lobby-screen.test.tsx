import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, renderScreenWithParams } from '../test/test-utils';
import { clearGuestToken, storeGuestToken } from '../context/guest-store';

/**
 * Feature 003 + 012 — participant Waiting screen with the pre-join consent gate.
 * The consent prompt is shown first when notices are outstanding; declining
 * holds the person; accepting begins waiting and the poll flips the view to
 * admitted. The api-client is mocked at the boundary so the consent + lobby
 * REST planes are driven without a live socket.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

import { LobbyScreen } from '../screens/join/lobby-screen';
const get = mockGet;
const post = mockPost;

const RESOLVE_OK = ok({
  meeting: {
    id: 'm1',
    title: 'Intake',
    timezone: 'Asia/Kolkata',
    durationMinutes: 30,
    occurrenceId: null,
  },
  role: 'PARTICIPANT',
  joinState: 'OPEN',
  startsAt: '2026-06-20T10:00:00.000Z',
  timezone: 'Asia/Kolkata',
});

const REQUIRED_ITEM = {
  policyId: 'p1',
  policyKey: 'therapy.consent',
  vertical: 'THERAPY',
  requiredVersionId: 'v1',
  version: 2,
  bodyI18nKey: 'org.consent.therapy.body',
  bodyByLocale: { en: 'You consent to this therapy session.' },
  acknowledgmentLabelI18nKey: 'org.consent.ack',
  standing: 'REQUIRED',
};

afterEach(() => {
  get.mockReset();
  post.mockReset();
  clearGuestToken();
});

it('shows the pre-join consent prompt, then waits after acceptance', async () => {
  storeGuestToken('guest-token');
  let accepted = false;

  get.mockImplementation((path: string) => {
    if (path === '/session/{meetingId}/consent/required') {
      return Promise.resolve(
        ok({
          meetingId: 'm1',
          items: accepted ? [] : [REQUIRED_ITEM],
          allSatisfied: accepted,
        }),
      );
    }
    if (path === '/lobby/arrivals/me') {
      return Promise.resolve(
        ok({
          arrival: {
            id: 'arr-1',
            state: 'WAITING',
            inviteStatus: 'UNKNOWN',
            reasonForVisit: null,
            arrivedAt: '2026-06-20T10:00:00.000Z',
            admittedAt: null,
            readmission: false,
            positionInQueue: 2,
            mediaHandoff: null,
          },
        }),
      );
    }
    return Promise.resolve(ok({}));
  });
  post.mockImplementation((path: string) => {
    if (path === '/join/resolve') return Promise.resolve(RESOLVE_OK);
    if (path === '/session/{meetingId}/consent/accept') {
      accepted = true;
      return Promise.resolve(
        ok({
          recordId: 'r1',
          decision: 'ACCEPT',
          policyId: 'p1',
          version: 2,
          subjectKey: 'guest:1',
          createdAt: '2026-06-20T10:00:00.000Z',
          allSatisfied: true,
        }),
      );
    }
    if (path === '/lobby/arrivals') {
      return Promise.resolve(
        ok({
          arrival: {
            id: 'arr-1',
            state: 'WAITING',
            inviteStatus: 'UNKNOWN',
            reasonForVisit: null,
            arrivedAt: '2026-06-20T10:00:00.000Z',
            admittedAt: null,
            readmission: false,
            positionInQueue: 2,
            mediaHandoff: null,
          },
        }),
      );
    }
    return Promise.resolve(ok({}));
  });

  renderScreenWithParams(LobbyScreen, { token: 'guest-token' });

  // The consent prompt appears (non-dismissable, requires acknowledgment).
  expect(await screen.findByText('Before you join')).toBeTruthy();

  // Acknowledge, then accept.
  fireEvent(
    screen.getByLabelText('I have read and understood this notice'),
    'valueChange',
    true,
  );
  fireEvent.press(screen.getByRole('button', { name: 'Accept and continue' }));

  // After acceptance the waiting position is shown.
  expect(
    await screen.findByText(
      'You are number 2 in line. Please wait to be admitted.',
    ),
  ).toBeTruthy();
});

it('flips to admitted when the poll reports the host decision', async () => {
  storeGuestToken('guest-token');

  get.mockImplementation((path: string) => {
    if (path === '/session/{meetingId}/consent/required') {
      return Promise.resolve(
        ok({ meetingId: 'm1', items: [], allSatisfied: true }),
      );
    }
    if (path === '/lobby/arrivals/me') {
      return Promise.resolve(
        ok({
          arrival: {
            id: 'arr-1',
            state: 'ADMITTED',
            inviteStatus: 'UNKNOWN',
            reasonForVisit: null,
            arrivedAt: '2026-06-20T10:00:00.000Z',
            admittedAt: '2026-06-20T10:01:00.000Z',
            readmission: false,
            positionInQueue: null,
            mediaHandoff: null,
          },
        }),
      );
    }
    return Promise.resolve(ok({}));
  });
  post.mockImplementation((path: string) => {
    if (path === '/join/resolve') return Promise.resolve(RESOLVE_OK);
    if (path === '/lobby/arrivals') {
      return Promise.resolve(
        ok({
          arrival: {
            id: 'arr-1',
            state: 'WAITING',
            inviteStatus: 'UNKNOWN',
            reasonForVisit: null,
            arrivedAt: '2026-06-20T10:00:00.000Z',
            admittedAt: null,
            readmission: false,
            positionInQueue: 1,
            mediaHandoff: null,
          },
        }),
      );
    }
    return Promise.resolve(ok({}));
  });

  renderScreenWithParams(LobbyScreen, { token: 'guest-token' });

  await waitFor(() =>
    expect(
      screen.getByText('You have been admitted. Connecting you now…'),
    ).toBeTruthy(),
  );
});
