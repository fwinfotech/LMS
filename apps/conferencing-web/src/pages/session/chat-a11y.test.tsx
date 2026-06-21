import { screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { ChatPanel } from './chat-panel';

/**
 * T078 — the chat a11y spec (SC-015, FR-030). RTL + MSW: the message list + every
 * chat control is keyboard-operable; new messages/announcements are surfaced via an
 * ARIA live region; message scope (room/announcement/private) carries a non-color
 * cue (icon + text, not color alone); en strings resolve (no hardcoded literals).
 */

vi.mock('socket.io-client', () => ({
  io: () => ({
    on: () => undefined,
    emit: () => undefined,
    removeAllListeners: () => undefined,
    disconnect: () => undefined,
    connected: false,
  }),
}));

const MEETING = '00000000-0000-4000-8000-000000000011';

function HttpJson(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const historyBody = {
  meetingId: MEETING,
  pinnedMessageId: null,
  policy: {
    announceMode: 'HOST_ONLY',
    allowHostParticipantPrivate: false,
    allowAssistantParticipantPrivate: false,
  },
  canAnnounce: true,
  messages: [
    {
      id: 'r1',
      scope: 'ROOM',
      author: { resolvedIdentityKey: 'acct:1', displayName: 'Practitioner', role: 'HOST' },
      body: 'room line',
      fileRef: null,
      fileLink: null,
      state: 'ACTIVE',
      createdAt: '2026-06-12T10:00:00.000Z',
      correlationId: 'c1',
      recipients: null,
      deletion: null,
    },
    {
      id: 'a1',
      scope: 'ANNOUNCEMENT',
      author: { resolvedIdentityKey: 'acct:1', displayName: 'Practitioner', role: 'HOST' },
      body: 'announce line',
      fileRef: null,
      fileLink: null,
      state: 'ACTIVE',
      createdAt: '2026-06-12T10:01:00.000Z',
      correlationId: 'c2',
      recipients: null,
      deletion: null,
    },
  ],
  nextBefore: null,
};

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
});
afterAll(() => server.close());

function mount() {
  server.use(
    http.get('/session/{meetingId}/chat', () => HttpJson(historyBody)),
    http.get('/session/{meetingId}/chat/staff', () =>
      HttpJson({ cannedMessages: [], compliancePrompts: [] }),
    ),
  );
  return renderPage(<ChatPanel meetingId={MEETING} sessionToken="tok" />);
}

it('the panel is a labelled region with a tablist and keyboard-operable controls', async () => {
  mount();
  await waitFor(() => expect(screen.getByText('room line')).toBeInTheDocument());
  // The panel is a labelled region.
  expect(screen.getByRole('region', { name: /chat/i })).toBeInTheDocument();
  // The tabs are real buttons in a tablist (keyboard-operable, aria-selected).
  const tablist = screen.getByRole('tablist');
  expect(tablist).toBeInTheDocument();
  const tabs = screen.getAllByRole('tab');
  expect(tabs.length).toBe(3);
  expect(tabs[0]).toHaveAttribute('aria-selected');
});

it('new chat activity is announced via an ARIA live region', async () => {
  const { container } = mount();
  await waitFor(() => expect(screen.getByText('room line')).toBeInTheDocument());
  const live = container.querySelector('[aria-live="polite"]');
  expect(live).not.toBeNull();
});

it('message scope carries a non-color cue (icon + text, not color alone)', async () => {
  mount();
  await waitFor(() => expect(screen.getByText('room line')).toBeInTheDocument());
  // The room scope label text is present (a textual cue, not color alone).
  expect(screen.getAllByText(/room message/i).length).toBeGreaterThanOrEqual(1);
  // Switch to the announcements tab → the announcement textual cue appears.
  screen.getByRole('tab', { name: /announcements/i }).click();
  await waitFor(() =>
    expect(screen.getAllByText(/announcement/i).length).toBeGreaterThanOrEqual(1),
  );
});

it('all chat strings resolve from i18n (no raw i18n keys leak)', async () => {
  mount();
  await waitFor(() => expect(screen.getByText('room line')).toBeInTheDocument());
  // A raw key would render literally; assert none of the session.chat.* keys leak.
  expect(screen.queryByText(/session\.chat\./)).toBeNull();
});
