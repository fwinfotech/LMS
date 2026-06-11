import { fireEvent, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  http,
  server,
  testAccount,
  testMeeting,
  testOccurrence,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { MeetingCreatePage } from './create';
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

interface RecurrenceBody {
  type?: string;
  firstStartLocal?: string;
  recurrence?: {
    freq?: string;
    interval?: number;
    byWeekday?: number[];
    count?: number;
  };
}

it('creates a weekly recurring series with the rule payload (US1-AS1)', async () => {
  signIn();
  let body: RecurrenceBody = {};
  server.use(
    http.post('/orgs/{orgId}/meetings', async ({ request, response }) => {
      body = (await request.json()) as RecurrenceBody;
      return response(201).json({
        meeting: testMeeting({ type: 'RECURRING' }),
        occurrences: [],
        joinLinks: [],
        conflicts: [],
      });
    }),
  );

  renderPage(<MeetingCreatePage />);

  fireEvent.change(screen.getByLabelText('Meeting type'), {
    target: { value: 'RECURRING' },
  });
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Weekly therapy' },
  });
  fireEvent.change(screen.getByLabelText('First session (local wall-clock)'), {
    target: { value: '2026-06-16T16:00' },
  });
  // Default freq is WEEKLY; tick Tuesday (value 1).
  fireEvent.click(screen.getByLabelText('Tue'));
  fireEvent.change(screen.getByLabelText('Number of sessions'), {
    target: { value: '8' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create meeting' }));

  expect(await screen.findByText('Meeting created.')).toBeInTheDocument();
  expect(body.type).toBe('RECURRING');
  expect(body.firstStartLocal).toBe('2026-06-16T16:00');
  expect(body.recurrence?.freq).toBe('WEEKLY');
  expect(body.recurrence?.byWeekday).toContain(1);
  expect(body.recurrence?.count).toBe(8);
});

function detailHandlers(occurrences = [testOccurrence()]) {
  return [
    http.get('/orgs/{orgId}/meetings/{meetingId}', ({ response }) =>
      response(200).json({ meeting: testMeeting({ type: 'RECURRING' }) }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/occurrences',
      ({ response }) => response(200).json({ items: occurrences, nextCursor: null }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/join-links',
      ({ response }) => response(200).json({ items: [] }),
    ),
    http.get('/orgs/{orgId}/meetings/{meetingId}/reminders', ({ response }) =>
      response(200).json({ items: [], nextCursor: null }),
    ),
  ];
}

const DETAIL_ROUTE = {
  route: `/meetings/${MEETING_ID}`,
  path: '/meetings/:meetingId',
};

it('reschedules only a single occurrence by default (US1-AS3)', async () => {
  signIn();
  let patchedOccurrence = false;
  server.use(
    ...detailHandlers(),
    http.patch(
      '/orgs/{orgId}/meetings/{meetingId}/occurrences/{occurrenceId}',
      ({ response }) => {
        patchedOccurrence = true;
        return response(200).json({
          occurrence: testOccurrence({ isOverride: true }),
        });
      },
    ),
  );

  renderPage(<MeetingDetailPage />, DETAIL_ROUTE);

  const occSection = await screen.findByRole('region', { name: 'Sessions' });
  fireEvent.click(
    within(occSection).getByRole('button', { name: 'Reschedule' }),
  );

  // The single-vs-series choice is surfaced; "this session only" is default.
  expect(screen.getByLabelText('This session only')).toBeChecked();
  fireEvent.change(screen.getByLabelText('New time'), {
    target: { value: '2026-06-21T16:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save session time' }));

  expect(await screen.findByText('Session rescheduled.')).toBeInTheDocument();
  expect(patchedOccurrence).toBe(true);
});

it('edits the whole series when that scope is chosen (US1-AS4)', async () => {
  signIn();
  let patchedSeries = false;
  server.use(
    ...detailHandlers(),
    http.patch('/orgs/{orgId}/meetings/{meetingId}/series', ({ response }) => {
      patchedSeries = true;
      return response(200).json({
        meeting: testMeeting({ type: 'RECURRING' }),
        occurrences: [testOccurrence()],
      });
    }),
  );

  renderPage(<MeetingDetailPage />, DETAIL_ROUTE);

  const occSection = await screen.findByRole('region', { name: 'Sessions' });
  fireEvent.click(
    within(occSection).getByRole('button', { name: 'Reschedule' }),
  );
  fireEvent.click(screen.getByLabelText('The whole series'));
  fireEvent.change(screen.getByLabelText('New time'), {
    target: { value: '2026-06-21T17:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save series' }));

  expect(await screen.findByText('Series updated.')).toBeInTheDocument();
  expect(patchedSeries).toBe(true);
});
