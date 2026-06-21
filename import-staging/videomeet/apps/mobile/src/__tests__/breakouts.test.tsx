import { render, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NavigationContainer } from '@react-navigation/native';
import { I18nextProvider } from 'react-i18next';
import { ok, renderWithProviders } from '../test/test-utils';
import i18n from '../i18n';
import { breakoutQueryKeys } from '../hooks/use-breakouts';
import type { RosterEntryDto } from '../hooks/use-session';

/**
 * Feature 007 — the participant breakout banner + the host breakout panel. The
 * api-client is mocked at the boundary; the media switch is a fake callback (no
 * live SFU). Covers: the banner rendering the caller's breakout + roster; the
 * banner driving the media switch + announcement on a placement change; and the
 * host opening >=2 named breakout rooms.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockPut = jest.fn();
const mockDelete = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
    PATCH: (...args: unknown[]) => mockPatch(...args),
    PUT: (...args: unknown[]) => mockPut(...args),
    DELETE: (...args: unknown[]) => mockDelete(...args),
  },
}));

import { BreakoutBanner } from '../components/session/breakout-banner';
import { BreakoutPanel } from '../components/session/breakout-panel';

const get = mockGet;
const post = mockPost;

function placement(over: Record<string, unknown> = {}) {
  return ok({
    meetingId: 'm1',
    breakoutSessionId: 'bs-1',
    roomId: 'r1',
    roomName: 'Group A',
    role: 'MEMBER',
    mediaToken: 'mt-room',
    serverUrl: null,
    expiresAt: null,
    roomMembers: [
      { participantId: 'p1', displayName: 'Asha', role: 'MEMBER' },
      { participantId: 'p2', displayName: 'Dr Rao', role: 'OBSERVER' },
    ],
    timer: null,
    chatScope: { available: false, channelKey: null },
    ...over,
  });
}

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
});

it('renders the caller breakout with its roster incl. a visible observer (US4)', async () => {
  get.mockResolvedValue(placement());
  const switchRoom = jest.fn(async () => undefined);

  renderWithProviders(
    <BreakoutBanner
      meetingId="m1"
      sessionToken="guest-token"
      switchRoom={switchRoom}
    />,
  );

  expect(await screen.findByText('You are in Group A.')).toBeTruthy();
  expect(screen.getByText('Asha')).toBeTruthy();
  // The observer is shown present (FR-016) — never hidden.
  expect(screen.getByText('Dr Rao  👁 Observer')).toBeTruthy();
});

it('switches the media room + announces when the placement changes', async () => {
  // First read: in the main room (recorded silently — no switch). Then a committed
  // breakout move arrives: in production the session socket invalidates and the
  // my-placement query refetches the TARGET-ROOM credential; here we drive that
  // same cache update via `setQueryData` so the banner reacts to the CHANGE.
  get.mockResolvedValue(
    placement({
      roomId: null,
      roomName: null,
      breakoutSessionId: null,
      roomMembers: [],
    }),
  );
  const switchRoom = jest.fn(async () => undefined);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <NavigationContainer>
          <BreakoutBanner
            meetingId="m1"
            sessionToken="guest-token"
            switchRoom={switchRoom}
          />
        </NavigationContainer>
      </QueryClientProvider>
    </I18nextProvider>,
  );

  // First load (main room) must complete so the banner records the baseline
  // placement (recorded silently — no media switch yet).
  expect(
    await screen.findByText('You are in the main room.'),
  ).toBeTruthy();
  expect(switchRoom).not.toHaveBeenCalled();

  // A committed move into Group A — the my-placement cache is updated (the socket
  // path). The banner switches the media room to the target-room credential.
  const movedInto = placement().data;
  queryClient.setQueryData(
    [breakoutQueryKeys.me, 'm1', 'guest-token'],
    movedInto,
  );

  await waitFor(() =>
    expect(switchRoom).toHaveBeenCalledWith(null, 'mt-room'),
  );
  expect(await screen.findByText('You are in Group A.')).toBeTruthy();
});

it('lets the host open two named breakout rooms (US1)', async () => {
  get.mockResolvedValue(
    ok({
      meetingId: 'm1',
      breakoutSessionId: null,
      status: 'CLOSED',
      openedAt: null,
      rooms: [],
      timer: null,
      inheritedPolicy: {
        recordingActive: false,
        consentRequired: false,
        sharePermissionMode: 'HOST_ONLY',
      },
      memberships: [],
    }),
  );
  post.mockResolvedValue(
    ok({
      meetingId: 'm1',
      breakoutSessionId: 'bs-1',
      status: 'OPEN',
      openedAt: '2026-06-20T10:00:00.000Z',
      rooms: [],
      timer: null,
      inheritedPolicy: {
        recordingActive: false,
        consentRequired: false,
        sharePermissionMode: 'HOST_ONLY',
      },
      memberships: [],
    }),
  );

  const roster: RosterEntryDto[] = [];

  renderWithProviders(
    <BreakoutPanel
      meetingId="m1"
      sessionToken="host-token"
      roster={roster}
    />,
  );

  fireEvent.changeText(await screen.findByLabelText('Room 1 name'), 'Group A');
  fireEvent.changeText(screen.getByLabelText('Room 2 name'), 'Group B');
  fireEvent.press(screen.getByRole('button', { name: 'Open breakouts' }));

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/session/{meetingId}/breakouts',
      expect.objectContaining({
        body: expect.objectContaining({
          rooms: [{ name: 'Group A' }, { name: 'Group B' }],
        }),
      }),
    ),
  );
});

it('blocks opening with fewer than two rooms (US1)', async () => {
  get.mockResolvedValue(
    ok({
      meetingId: 'm1',
      breakoutSessionId: null,
      status: 'CLOSED',
      openedAt: null,
      rooms: [],
      timer: null,
      inheritedPolicy: {
        recordingActive: false,
        consentRequired: false,
        sharePermissionMode: 'HOST_ONLY',
      },
      memberships: [],
    }),
  );

  renderWithProviders(
    <BreakoutPanel meetingId="m1" sessionToken="host-token" roster={[]} />,
  );

  fireEvent.changeText(await screen.findByLabelText('Room 1 name'), 'Only one');
  fireEvent.press(screen.getByRole('button', { name: 'Open breakouts' }));

  expect(
    await screen.findByText('Create at least two breakout rooms.'),
  ).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});
