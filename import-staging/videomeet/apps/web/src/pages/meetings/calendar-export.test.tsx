import { fireEvent, screen, within } from '@testing-library/react';
import { HttpResponse } from 'msw';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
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

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'SUMMARY:Therapy session',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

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
        response(200).json({ items: [testJoinLink()] }),
    ),
    http.get('/orgs/{orgId}/meetings/{meetingId}/reminders', ({ response }) =>
      response(200).json({ items: [], nextCursor: null }),
    ),
  ];
}

beforeEach(() => {
  // jsdom lacks object-URL + anchor download plumbing.
  Object.defineProperty(URL, 'createObjectURL', {
    value: vi.fn(() => 'blob:mock'),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    value: vi.fn(),
    writable: true,
    configurable: true,
  });
});

it('downloads the .ics for a scheduled meeting (US6-AS1)', async () => {
  signIn();
  let requestedRole: string | null = null;
  const clickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => undefined);
  server.use(
    ...baseHandlers(),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/calendar.ics',
      ({ request, response }) => {
        requestedRole = new URL(request.url).searchParams.get('role');
        return response.untyped(
          new HttpResponse(ICS, {
            headers: { 'content-type': 'text/calendar; charset=utf-8' },
          }),
        );
      },
    ),
  );

  renderPage(<MeetingDetailPage />, DETAIL_ROUTE);

  const section = await screen.findByRole('region', {
    name: 'Add to calendar',
  });
  fireEvent.click(
    within(section).getByRole('button', { name: 'Download .ics' }),
  );

  await vi.waitFor(() => expect(clickSpy).toHaveBeenCalled());
  expect(requestedRole).toBe('PARTICIPANT');
  clickSpy.mockRestore();
});

it('offers no active-event export for a cancelled meeting (US6-AS3)', async () => {
  signIn();
  server.use(...baseHandlers({ status: 'CANCELLED' }));

  renderPage(<MeetingDetailPage />, DETAIL_ROUTE);

  const section = await screen.findByRole('region', {
    name: 'Add to calendar',
  });
  expect(
    within(section).getByText(
      'A cancelled meeting cannot be added to a calendar.',
    ),
  ).toBeInTheDocument();
  expect(
    within(section).queryByRole('button', { name: 'Download .ics' }),
  ).not.toBeInTheDocument();
});
