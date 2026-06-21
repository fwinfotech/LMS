import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { MembersPage } from './index';
import { MemberDetailPage } from './member-detail';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const MEMBER_ID = 'b6f054a0-0000-4000-8000-00000000000a';

function signInAs(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ mfaEnabled: true }),
    membership: { organizationId: ORG_ID, role },
  });
}

function member(
  overrides: Partial<{
    id: string;
    displayName: string;
    email: string;
    role: OrgRole;
    status: 'ACTIVE' | 'REVOKED';
    mfaEnabled: boolean;
  }> = {},
) {
  return {
    id: overrides.id ?? MEMBER_ID,
    accountId: '7d8b54a0-0000-4000-8000-000000000002',
    displayName: overrides.displayName ?? 'Member One',
    email: overrides.email ?? 'member@firm.test',
    role: overrides.role ?? ('HOST' as OrgRole),
    status: overrides.status ?? ('ACTIVE' as const),
    mfaEnabled: overrides.mfaEnabled ?? false,
    createdAt: '2026-06-01T00:00:00.000Z',
    revokedAt: null,
  };
}

function membersHandler(items = [member()]) {
  return http.get('/orgs/{orgId}/members', ({ response }) =>
    response(200).json({ items, nextCursor: null }),
  );
}

const DETAIL_ROUTE = {
  route: `/members/${MEMBER_ID}`,
  path: '/members/:membershipId',
};

it('renders the directory with role, status and MFA badges (US2-AS4)', async () => {
  server.use(
    membersHandler([
      member(),
      member({
        id: 'b6f054a0-0000-4000-8000-00000000000b',
        displayName: 'Member Two',
        email: 'two@firm.test',
        role: 'AUDITOR',
        mfaEnabled: true,
      }),
    ]),
  );

  signInAs('ADMIN');
  renderPage(<MembersPage />);

  expect(await screen.findByText(/Member One/)).toBeInTheDocument();
  expect(screen.getByText('Practitioner')).toBeInTheDocument();
  expect(screen.getByText('Auditor')).toBeInTheDocument();
  expect(screen.getByText('MFA enabled')).toBeInTheDocument();
  expect(screen.getByText('No MFA')).toBeInTheDocument();
});

it('renders the typed permission-denied state (Participant-facing 403)', async () => {
  server.use(
    http.get('/orgs/{orgId}/members', ({ response }) =>
      response.untyped(
        apiError(403, 'PERMISSION_DENIED', { permission: 'member:read' }),
      ),
    ),
  );

  signInAs('PARTICIPANT');
  renderPage(<MembersPage />);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'You are not permitted to do this.',
  );
});

it('changes a role from the member detail (US2-AS6)', async () => {
  let patchedRole: unknown = null;
  server.use(
    membersHandler(),
    http.patch(
      '/orgs/{orgId}/members/{membershipId}/role',
      async ({ request, response }) => {
        const body = await request.json();
        patchedRole = body.role;
        return response(200).json({
          membership: member({ role: body.role }),
        });
      },
    ),
  );

  signInAs('OWNER');
  renderPage(<MemberDetailPage />, DETAIL_ROUTE);

  fireEvent.change(await screen.findByLabelText('Role'), {
    target: { value: 'ASSISTANT' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Change role' }));

  expect(await screen.findByRole('status')).toHaveTextContent(
    'Role updated to Assistant.',
  );
  expect(patchedRole).toBe('ASSISTANT');
});

it('surfaces the typed LAST_OWNER 409 on a sole-owner demotion (FR-009)', async () => {
  server.use(
    membersHandler([member({ role: 'OWNER' })]),
    http.patch('/orgs/{orgId}/members/{membershipId}/role', ({ response }) =>
      response.untyped(apiError(409, 'LAST_OWNER')),
    ),
  );

  signInAs('OWNER');
  renderPage(<MemberDetailPage />, DETAIL_ROUTE);

  fireEvent.change(await screen.findByLabelText('Role'), {
    target: { value: 'ADMIN' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Change role' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'must keep at least one owner',
  );
});

it('hides role editing of an OWNER/ADMIN target from an ADMIN actor (matrix)', async () => {
  server.use(membersHandler([member({ role: 'OWNER' })]));

  signInAs('ADMIN');
  renderPage(<MemberDetailPage />, DETAIL_ROUTE);

  expect(await screen.findByText(/member@firm.test/)).toBeInTheDocument();
  expect(screen.queryByLabelText('Role')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Revoke access' }),
  ).not.toBeInTheDocument();
});

it('revokes a membership after confirm (FR-011)', async () => {
  let revoked = false;
  server.use(
    membersHandler(),
    http.delete('/orgs/{orgId}/members/{membershipId}', ({ response }) => {
      revoked = true;
      return response(204).empty();
    }),
  );

  signInAs('OWNER');
  renderPage(<MemberDetailPage />, DETAIL_ROUTE);

  fireEvent.click(
    await screen.findByRole('button', { name: 'Revoke access' }),
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm revoke access' }),
  );

  await waitFor(() => expect(revoked).toBe(true));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Membership revoked',
  );
});

it('resets a member MFA after confirm (US4-AS6)', async () => {
  let resetCalled = false;
  server.use(
    membersHandler([member({ mfaEnabled: true })]),
    http.post(
      '/orgs/{orgId}/members/{membershipId}/mfa-reset',
      ({ response }) => {
        resetCalled = true;
        return response(204).empty();
      },
    ),
  );

  signInAs('OWNER');
  renderPage(<MemberDetailPage />, DETAIL_ROUTE);

  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Reset two-factor authentication',
    }),
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm two-factor reset' }),
  );

  await waitFor(() => expect(resetCalled).toBe(true));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'the member must re-enroll',
  );
});

it('surfaces the 403 when an ADMIN MFA-resets a privileged member', async () => {
  server.use(
    membersHandler([member({ role: 'OWNER', mfaEnabled: true })]),
    http.post(
      '/orgs/{orgId}/members/{membershipId}/mfa-reset',
      ({ response }) =>
        response.untyped(
          apiError(403, 'PERMISSION_DENIED', {
            permission: 'member:mfa:reset',
          }),
        ),
    ),
  );

  signInAs('ADMIN');
  renderPage(<MemberDetailPage />, DETAIL_ROUTE);

  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Reset two-factor authentication',
    }),
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm two-factor reset' }),
  );

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'You are not permitted to do this.',
  );
});

it('forces a password reset after confirm (US6 forced reset)', async () => {
  let forced = false;
  server.use(
    membersHandler(),
    http.post(
      '/orgs/{orgId}/members/{membershipId}/password-reset',
      ({ response }) => {
        forced = true;
        return response(200).json({});
      },
    ),
  );

  signInAs('OWNER');
  renderPage(<MemberDetailPage />, DETAIL_ROUTE);

  fireEvent.click(
    await screen.findByRole('button', { name: 'Force a password reset' }),
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm forced password reset' }),
  );

  await waitFor(() => expect(forced).toBe(true));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Reset email sent',
  );
});
