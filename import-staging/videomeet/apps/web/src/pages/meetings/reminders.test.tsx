import { screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  http,
  server,
  testAccount,
  testJoinLink,
  testMeeting,
  testOccurrence,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { MeetingDetailPage } from './detail';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';
const OCC_ID = 'e1f054a0-0000-4000-8000-000000000020';

function signIn(role: OrgRole = 'HOST') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

const DETAIL_ROUTE = {
  route: `/meetings/${MEETING_ID}`,
  path: '/meetings/:meetingId',
};

it('renders the reminder schedule with viewer-local due times and states (US7)', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/meetings/{meetingId}', ({ response }) =>
      response(200).json({ meeting: testMeeting() }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/occurrences',
      ({ response }) =>
        response(200).json({ items: [testOccurrence()], nextCursor: null }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/join-links',
      ({ response }) => response(200).json({ items: [testJoinLink()] }),
    ),
    http.get('/orgs/{orgId}/meetings/{meetingId}/reminders', ({ response }) =>
      response(200).json({
        items: [
          {
            id: 'aa1054a0-0000-4000-8000-000000000040',
            occurrenceId: OCC_ID,
            offsetMinutes: 1440,
            dueAt: '2026-06-19T10:30:00.000Z',
            channel: 'EMAIL',
            recipientScope: 'ALL',
            state: 'PENDING',
            firedAt: null,
            stale: false,
          },
          {
            id: 'aa1054a0-0000-4000-8000-000000000041',
            occurrenceId: OCC_ID,
            offsetMinutes: 10,
            dueAt: '2026-06-20T10:20:00.000Z',
            channel: 'EMAIL',
            recipientScope: 'ALL',
            state: 'FIRED',
            firedAt: '2026-06-20T10:20:01.000Z',
            stale: false,
          },
        ],
        nextCursor: null,
      }),
    ),
  );

  renderPage(<MeetingDetailPage />, DETAIL_ROUTE);

  const section = await screen.findByRole('region', { name: 'Reminders' });
  // Both reminder states render.
  expect(within(section).getByText('Scheduled')).toBeInTheDocument();
  expect(within(section).getByText('Sent')).toBeInTheDocument();
  // Offsets render in human terms.
  expect(within(section).getByText('1440 min before')).toBeInTheDocument();
  expect(within(section).getByText('10 min before')).toBeInTheDocument();
  // Due times render (viewer-local, zone-qualified) — assert a date is present.
  expect(within(section).getAllByText(/2026/).length).toBeGreaterThan(0);
});

it('shows an empty reminder state when none are scheduled', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/meetings/{meetingId}', ({ response }) =>
      response(200).json({ meeting: testMeeting() }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/occurrences',
      ({ response }) =>
        response(200).json({ items: [testOccurrence()], nextCursor: null }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/join-links',
      ({ response }) => response(200).json({ items: [] }),
    ),
    http.get('/orgs/{orgId}/meetings/{meetingId}/reminders', ({ response }) =>
      response(200).json({ items: [], nextCursor: null }),
    ),
  );

  renderPage(<MeetingDetailPage />, DETAIL_ROUTE);

  const section = await screen.findByRole('region', { name: 'Reminders' });
  expect(
    within(section).getByText('No reminders are scheduled.'),
  ).toBeInTheDocument();
});
