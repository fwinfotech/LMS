import { fireEvent, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import { http, server, testAccount, testMeeting } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { MeetingCreatePage } from './create';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const TEMPLATE_ID = 'a2b054a0-0000-4000-8000-000000000099';

function signIn(role: OrgRole = 'HOST') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

it('passes the optional templateId through on create (US5-AS1)', async () => {
  signIn();
  let body: { templateId?: string } = {};
  server.use(
    http.post('/orgs/{orgId}/meetings', async ({ request, response }) => {
      body = (await request.json()) as { templateId?: string };
      return response(201).json({
        meeting: testMeeting({ templateId: TEMPLATE_ID }),
        occurrences: [],
        joinLinks: [],
        conflicts: [],
      });
    }),
  );

  renderPage(<MeetingCreatePage />);

  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Templated session' },
  });
  fireEvent.change(screen.getByLabelText('Start time'), {
    target: { value: '2026-06-20T16:00' },
  });
  fireEvent.change(screen.getByLabelText('Template (optional)'), {
    target: { value: TEMPLATE_ID },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create meeting' }));

  expect(await screen.findByText('Meeting created.')).toBeInTheDocument();
  expect(body.templateId).toBe(TEMPLATE_ID);
});

it('omits templateId and uses org defaults when no template is chosen (US5-AS3)', async () => {
  signIn();
  let body: Record<string, unknown> = {};
  server.use(
    http.post('/orgs/{orgId}/meetings', async ({ request, response }) => {
      body = (await request.json()) as Record<string, unknown>;
      return response(201).json({
        meeting: testMeeting(),
        occurrences: [],
        joinLinks: [],
        conflicts: [],
      });
    }),
  );

  renderPage(<MeetingCreatePage />);

  // The "no template available" note is shown.
  expect(
    screen.getByText('No templates are available yet.'),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Plain session' },
  });
  fireEvent.change(screen.getByLabelText('Start time'), {
    target: { value: '2026-06-20T16:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create meeting' }));

  expect(await screen.findByText('Meeting created.')).toBeInTheDocument();
  expect('templateId' in body).toBe(false);
});
