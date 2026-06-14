import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, renderWithProviders } from '../test/test-utils';

/**
 * Feature 006 — the in-session chat panel. The api-client is mocked at the
 * boundary. Covers: the room history render; sending a room message over POST
 * /chat/messages with the trimmed body; inline empty-message validation; and the
 * tab switch to the private composer with its recipient field. The server is
 * authoritative; the client never authorizes.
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

import { ChatPanel } from '../components/session/chat-panel';

const get = mockGet;
const post = mockPost;

function historyDto(messages: unknown[] = [], over: Record<string, unknown> = {}) {
  return ok({
    meetingId: 'm1',
    pinnedMessageId: null,
    policy: {
      announceMode: 'HOST_ONLY',
      allowHostParticipantPrivate: false,
      allowAssistantParticipantPrivate: false,
    },
    canAnnounce: false,
    messages,
    nextBefore: null,
    ...over,
  });
}

const STAFF_EMPTY = ok({ cannedMessages: [], compliancePrompts: [] });

beforeEach(() => {
  get.mockImplementation((path: string) => {
    if (path === '/session/{meetingId}/chat/staff') return Promise.resolve(STAFF_EMPTY);
    return Promise.resolve(
      historyDto([
        {
          id: 'msg-1',
          scope: 'ROOM',
          author: { resolvedIdentityKey: 'guest:1', displayName: 'Asha', role: 'PARTICIPANT' },
          body: 'Hello everyone',
          fileRef: null,
          fileLink: null,
          state: 'ACTIVE',
          createdAt: '2026-06-20T10:00:00.000Z',
          correlationId: 'c1',
          recipients: null,
          deletion: null,
        },
      ]),
    );
  });
});

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
});

it('renders room history and sends a room message (US1)', async () => {
  post.mockResolvedValue(
    ok({
      id: 'msg-2',
      scope: 'ROOM',
      author: { resolvedIdentityKey: 'guest:1', displayName: 'Asha', role: 'PARTICIPANT' },
      body: 'Hi',
      fileRef: null,
      fileLink: null,
      state: 'ACTIVE',
      createdAt: '2026-06-20T10:01:00.000Z',
      correlationId: 'c2',
      recipients: null,
      deletion: null,
    }),
  );

  renderWithProviders(
    <ChatPanel meetingId="m1" sessionToken="guest-token" />,
  );

  expect(await screen.findByText('Hello everyone')).toBeTruthy();

  fireEvent.changeText(
    screen.getByLabelText('Type a message'),
    '  Hi there  ',
  );
  fireEvent.press(screen.getByRole('button', { name: 'Send' }));

  // The trimmed body is posted to the room-message endpoint.
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/session/{meetingId}/chat/messages',
      expect.objectContaining({
        body: expect.objectContaining({ body: 'Hi there' }),
      }),
    ),
  );
});

it('blocks an empty message with inline validation (FR-004)', async () => {
  renderWithProviders(
    <ChatPanel meetingId="m1" sessionToken="guest-token" />,
  );
  await screen.findByText('Hello everyone');

  fireEvent.press(screen.getByRole('button', { name: 'Send' }));

  expect(await screen.findByText('Enter a message to send.')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

it('switches to the private tab and shows the recipient field (US3)', async () => {
  renderWithProviders(
    <ChatPanel meetingId="m1" sessionToken="guest-token" />,
  );
  await screen.findByText('Hello everyone');

  fireEvent.press(screen.getByRole('tab', { name: 'Private' }));

  expect(
    screen.getByLabelText('Recipients (comma-separated participant ids)'),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Send private' })).toBeTruthy();
});
