import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import {
  apiError,
  http,
  server,
  testAccount,
  testAutoAdmitRule,
  testMeetingSummary,
  testMember,
  testPreScreeningGrant,
} from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { AutoAdmitPage } from './auto-admit';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const MEETING_ID = 'd1e054a0-0000-4000-8000-000000000010';
const ASSISTANT_ID = '7d8b54a0-0000-4000-8000-000000000003';

function signIn(role: OrgRole = 'OWNER') {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

/** Handlers for the meeting + member pickers in the pre-screening section. */
function supportingHandlers() {
  return [
    http.get('/orgs/{orgId}/meetings', ({ response }) =>
      response(200).json({
        items: [testMeetingSummary({ id: MEETING_ID, title: 'Therapy session' })],
        nextCursor: null,
      }),
    ),
    http.get('/orgs/{orgId}/members', ({ response }) =>
      response(200).json({
        items: [
          testMember({
            accountId: ASSISTANT_ID,
            displayName: 'Asha Assistant',
            role: 'ASSISTANT',
          }),
        ],
        nextCursor: null,
      }),
    ),
  ];
}

it('renders the precedence note and current rules (US3)', async () => {
  signIn();
  server.use(
    ...supportingHandlers(),
    http.get('/orgs/{orgId}/lobby/auto-admit-rules', ({ response }) =>
      response(200).json({ items: [testAutoAdmitRule()] }),
    ),
  );

  renderPage(<AutoAdmitPage />, { route: '/settings/auto-admit' });

  expect(
    await screen.findByText(/Precedence: a locked room wins/),
  ).toBeInTheDocument();
  // The seeded rule (Assistant · any invite → Auto-admit) renders its summary.
  expect(
    await screen.findByText('Assistant · Any invite status → Auto-admit'),
  ).toBeInTheDocument();
});

it('creates a role-matched auto-admit rule (US3-AS1)', async () => {
  signIn();
  let created: { matchRole?: string; outcome?: string } | null = null;
  server.use(
    ...supportingHandlers(),
    http.get('/orgs/{orgId}/lobby/auto-admit-rules', ({ response }) =>
      response(200).json({ items: [] }),
    ),
    http.post(
      '/orgs/{orgId}/lobby/auto-admit-rules',
      async ({ request, response }) => {
        created = (await request.json()) as {
          matchRole?: string;
          outcome?: string;
        };
        return response(201).json({ rule: testAutoAdmitRule() });
      },
    ),
  );

  renderPage(<AutoAdmitPage />, { route: '/settings/auto-admit' });

  fireEvent.change(await screen.findByLabelText('Match role'), {
    target: { value: 'ASSISTANT' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));

  await waitFor(() => expect(created).not.toBeNull());
  expect(created).toMatchObject({ matchRole: 'ASSISTANT', outcome: 'ADMIT' });
  expect(await screen.findByText('Rule added.')).toBeInTheDocument();
});

it('surfaces the both-null match validation error before the round-trip', async () => {
  signIn();
  let posted = false;
  server.use(
    ...supportingHandlers(),
    http.get('/orgs/{orgId}/lobby/auto-admit-rules', ({ response }) =>
      response(200).json({ items: [] }),
    ),
    http.post('/orgs/{orgId}/lobby/auto-admit-rules', ({ response }) => {
      posted = true;
      return response(201).json({ rule: testAutoAdmitRule() });
    }),
  );

  renderPage(<AutoAdmitPage />, { route: '/settings/auto-admit' });

  // Neither match condition selected → submit blocked by the client schema.
  fireEvent.click(await screen.findByRole('button', { name: 'Add rule' }));

  expect(
    await screen.findByText(
      'Choose at least a role or an invite status to match',
    ),
  ).toBeInTheDocument();
  expect(posted).toBe(false);
});

it('deletes an auto-admit rule', async () => {
  signIn();
  let deleted = false;
  server.use(
    ...supportingHandlers(),
    http.get('/orgs/{orgId}/lobby/auto-admit-rules', ({ response }) =>
      response(200).json({ items: deleted ? [] : [testAutoAdmitRule()] }),
    ),
    http.delete(
      '/orgs/{orgId}/lobby/auto-admit-rules/{ruleId}',
      ({ response }) => {
        deleted = true;
        return response(204).empty();
      },
    ),
  );

  renderPage(<AutoAdmitPage />, { route: '/settings/auto-admit' });

  fireEvent.click(await screen.findByRole('button', { name: 'Delete rule' }));

  expect(
    await screen.findByText(
      'No auto-admit rules — everyone waits to be admitted (default-deny).',
    ),
  ).toBeInTheDocument();
});

// ── Pre-screening grants (US4) ───────────────────────────────────────────────

it('grants and lists a pre-screening grant for a meeting (US4-AS1)', async () => {
  signIn();
  let granted = false;
  server.use(
    ...supportingHandlers(),
    http.get('/orgs/{orgId}/lobby/auto-admit-rules', ({ response }) =>
      response(200).json({ items: [] }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/prescreening-grants',
      ({ response }) =>
        response(200).json({
          items: granted ? [testPreScreeningGrant()] : [],
        }),
    ),
    http.post(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/prescreening-grants',
      ({ response }) => {
        granted = true;
        return response(201).json({ grant: testPreScreeningGrant() });
      },
    ),
  );

  renderPage(<AutoAdmitPage />, { route: '/settings/auto-admit' });

  // Pick the meeting → the assistant picker + grant form appears.
  // Wait for the meeting option to load before selecting it (jsdom ignores a
  // change to a not-yet-rendered option value).
  await screen.findByRole('option', { name: 'Therapy session' });
  fireEvent.change(screen.getByLabelText('Meeting'), {
    target: { value: MEETING_ID },
  });
  fireEvent.change(await screen.findByLabelText('Assistant'), {
    target: { value: ASSISTANT_ID },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Grant pre-screening' }));

  expect(await screen.findByText('Pre-screening granted.')).toBeInTheDocument();
  // The granted assistant appears in the live-grant list (with a Revoke action,
  // which is unique to a list row — the picker only has the name as an option).
  expect(
    await screen.findByRole('button', { name: 'Revoke' }),
  ).toBeInTheDocument();
});

it('renders the duplicate-grant 409 state', async () => {
  signIn();
  server.use(
    ...supportingHandlers(),
    http.get('/orgs/{orgId}/lobby/auto-admit-rules', ({ response }) =>
      response(200).json({ items: [] }),
    ),
    http.get(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/prescreening-grants',
      ({ response }) => response(200).json({ items: [] }),
    ),
    http.post(
      '/orgs/{orgId}/meetings/{meetingId}/lobby/prescreening-grants',
      ({ response }) => response.untyped(apiError(409, 'INVALID_LOBBY_STATE')),
    ),
  );

  renderPage(<AutoAdmitPage />, { route: '/settings/auto-admit' });

  // Wait for the meeting option to load before selecting it (jsdom ignores a
  // change to a not-yet-rendered option value).
  await screen.findByRole('option', { name: 'Therapy session' });
  fireEvent.change(screen.getByLabelText('Meeting'), {
    target: { value: MEETING_ID },
  });
  fireEvent.change(await screen.findByLabelText('Assistant'), {
    target: { value: ASSISTANT_ID },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Grant pre-screening' }));

  expect(
    await screen.findByText(
      'That action is not allowed in the current room state.',
    ),
  ).toBeInTheDocument();
});
