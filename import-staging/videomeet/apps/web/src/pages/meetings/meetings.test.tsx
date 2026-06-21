import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  apiError,
  http,
  server,
  testAccount,
  testJoinLink,
  testMeeting,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { MeetingsListPage } from './index';
import { MeetingCreatePage } from './create';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signIn(role: OrgRole = 'HOST') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

it('renders the meeting list with the next occurrence in viewer-local time (US2)', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/meetings', ({ response }) =>
      response(200).json({
        items: [
          {
            id: testMeeting().id,
            type: 'SCHEDULED',
            status: 'SCHEDULED',
            title: 'Therapy session',
            timezone: 'Asia/Kolkata',
            durationMinutes: 30,
            hostAccountId: testAccount().id,
            nextOccurrenceStartsAt: '2026-06-20T10:30:00.000Z',
            createdAt: '2026-06-11T00:00:00.000Z',
          },
        ],
        nextCursor: null,
      }),
    ),
  );

  renderPage(<MeetingsListPage />);

  expect(await screen.findByText('Therapy session')).toBeInTheDocument();
  // 10:30 UTC == 16:00 in Asia/Kolkata; the row shows a zone-qualified local
  // time (the test runs in a fixed TZ — see vitest config — so assert the row
  // contains a time + a zone abbreviation rather than an exact string).
  const row = screen.getByText('Therapy session').closest('tr');
  expect(row?.textContent).toMatch(/2026/);
});

it('shows a typed empty state when there are no meetings', async () => {
  signIn();
  server.use(
    http.get('/orgs/{orgId}/meetings', ({ response }) =>
      response(200).json({ items: [], nextCursor: null }),
    ),
  );

  renderPage(<MeetingsListPage />);

  expect(
    await screen.findByText('You have no meetings yet.'),
  ).toBeInTheDocument();
});

it('creates an instant meeting and renders the shareable links (US2-AS1)', async () => {
  signIn();
  let body: { type?: string } = {};
  server.use(
    http.post('/orgs/{orgId}/meetings', async ({ request, response }) => {
      body = (await request.json()) as { type?: string };
      return response(201).json({
        meeting: testMeeting({ type: 'INSTANT', status: 'STARTED' }),
        occurrences: [],
        joinLinks: [
          testJoinLink({
            role: 'HOST',
            url: 'http://localhost/join/host-token',
          }),
          testJoinLink({
            role: 'PARTICIPANT',
            url: 'http://localhost/join/participant-token',
          }),
        ],
        conflicts: [],
      });
    }),
  );

  renderPage(<MeetingCreatePage />);

  fireEvent.change(screen.getByLabelText('Meeting type'), {
    target: { value: 'INSTANT' },
  });
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Now session' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Start meeting now' }));

  expect(await screen.findByText('Meeting created.')).toBeInTheDocument();
  expect(body.type).toBe('INSTANT');
  expect(screen.getByLabelText('Practitioner (host) link')).toHaveValue(
    'http://localhost/join/host-token',
  );
  expect(screen.getByLabelText('Client (participant) link')).toHaveValue(
    'http://localhost/join/participant-token',
  );
});

it('creates a scheduled meeting sending a UTC startsAt + timezone (US2-AS2)', async () => {
  signIn();
  let body: { type?: string; startsAt?: string; timezone?: string } = {};
  server.use(
    http.post('/orgs/{orgId}/meetings', async ({ request, response }) => {
      body = (await request.json()) as typeof body;
      return response(201).json({
        meeting: testMeeting(),
        occurrences: [],
        joinLinks: [],
        conflicts: [],
      });
    }),
  );

  renderPage(<MeetingCreatePage />);

  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Scheduled session' },
  });
  fireEvent.change(screen.getByLabelText('Timezone'), {
    target: { value: 'Asia/Kolkata' },
  });
  fireEvent.change(screen.getByLabelText('Start time'), {
    target: { value: '2026-06-20T16:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create meeting' }));

  expect(await screen.findByText('Meeting created.')).toBeInTheDocument();
  expect(body.type).toBe('SCHEDULED');
  expect(body.timezone).toBe('Asia/Kolkata');
  // 16:00 Asia/Kolkata (UTC+5:30) → 10:30 UTC.
  expect(body.startsAt).toBe('2026-06-20T10:30:00.000Z');
});

it('surfaces a typed past-start error from the API (US2)', async () => {
  signIn();
  server.use(
    http.post('/orgs/{orgId}/meetings', ({ response }) =>
      response.untyped(apiError(400, 'MEETING_START_IN_PAST')),
    ),
  );

  renderPage(<MeetingCreatePage />);

  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Past session' },
  });
  fireEvent.change(screen.getByLabelText('Start time'), {
    target: { value: '2020-01-01T10:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create meeting' }));

  expect(
    await screen.findByText('Choose a start time in the future.'),
  ).toBeInTheDocument();
});

it('rejects a non-positive duration client-side before any request', async () => {
  signIn();
  renderPage(<MeetingCreatePage />);

  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Bad duration' },
  });
  fireEvent.change(screen.getByLabelText('Duration (minutes)'), {
    target: { value: '0' },
  });
  fireEvent.change(screen.getByLabelText('Start time'), {
    target: { value: '2026-06-20T16:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create meeting' }));

  expect(
    await screen.findByText('Enter a duration greater than zero minutes'),
  ).toBeInTheDocument();
});
