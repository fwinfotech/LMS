import { fireEvent, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  apiError,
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

function baseHandlers(meetingOverrides = {}) {
  return [
    http.get('/orgs/{orgId}/meetings/{meetingId}', ({ response }) =>
      response(200).json({ meeting: testMeeting(meetingOverrides) }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/occurrences',
      ({ response }) =>
        response(200).json({ items: [testOccurrence()], nextCursor: null }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/join-links',
      ({ response }) =>
        response(200).json({ items: [testJoinLink({ role: 'PARTICIPANT' })] }),
    ),
    http.get('/orgs/{orgId}/meetings/{meetingId}/reminders', ({ response }) =>
      response(200).json({ items: [], nextCursor: null }),
    ),
  ];
}

it('cancels a meeting after confirmation and shows the cancelled state (US4-AS1)', async () => {
  signIn();
  let cancelled = false;
  server.use(
    ...baseHandlers(),
    http.post('/orgs/{orgId}/meetings/{meetingId}/cancel', ({ response }) => {
      cancelled = true;
      return response(200).json({
        meeting: testMeeting({ status: 'CANCELLED' }),
      });
    }),
  );

  renderPage(<MeetingDetailPage />, DETAIL_ROUTE);

  const cancelSection = await screen.findByRole('region', {
    name: 'Cancel meeting',
  });
  fireEvent.click(
    within(cancelSection).getByRole('button', { name: 'Cancel meeting' }),
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Yes, cancel this meeting' }),
  );

  expect(
    await screen.findByText('Meeting cancelled — its links no longer work.'),
  ).toBeInTheDocument();
  expect(cancelled).toBe(true);
});

it('reschedules a non-recurring meeting and confirms (US4-AS3)', async () => {
  signIn();
  let body: { startsAt?: string } = {};
  server.use(
    ...baseHandlers(),
    http.post(
      '/orgs/{orgId}/meetings/{meetingId}/reschedule',
      async ({ request, response }) => {
        body = (await request.json()) as { startsAt?: string };
        return response(200).json({
          meeting: testMeeting(),
          occurrence: testOccurrence(),
        });
      },
    ),
  );

  renderPage(<MeetingDetailPage />, DETAIL_ROUTE);

  const section = await screen.findByRole('region', {
    name: 'Reschedule meeting',
  });
  fireEvent.change(within(section).getByLabelText('New start time'), {
    target: { value: '2026-06-25T16:00' },
  });
  fireEvent.click(
    within(section).getByRole('button', { name: 'Save new time' }),
  );

  expect(await screen.findByText('Meeting rescheduled.')).toBeInTheDocument();
  // 16:00 Asia/Kolkata → 10:30 UTC.
  expect(body.startsAt).toBe('2026-06-25T10:30:00.000Z');
});

it('surfaces a typed 409 invalid-state error on reschedule (US4-AS5)', async () => {
  signIn();
  server.use(
    ...baseHandlers(),
    http.post('/orgs/{orgId}/meetings/{meetingId}/reschedule', ({ response }) =>
      response.untyped(apiError(409, 'INVALID_MEETING_STATE')),
    ),
  );

  renderPage(<MeetingDetailPage />, DETAIL_ROUTE);

  const section = await screen.findByRole('region', {
    name: 'Reschedule meeting',
  });
  fireEvent.change(within(section).getByLabelText('New start time'), {
    target: { value: '2026-06-25T16:00' },
  });
  fireEvent.click(
    within(section).getByRole('button', { name: 'Save new time' }),
  );

  expect(
    await screen.findByText(
      'This meeting can no longer be changed in its current state.',
    ),
  ).toBeInTheDocument();
});
