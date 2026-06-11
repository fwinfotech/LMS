import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import { apiError, http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { InvitationsPage } from './index';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';

function signInAs(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ mfaEnabled: true }),
    membership: { organizationId: ORG_ID, role },
  });
}

function invitation(
  overrides: Partial<{
    id: string;
    email: string;
    role: OrgRole;
    status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED' | 'SUPERSEDED';
  }> = {},
) {
  return {
    id: overrides.id ?? 'd1e054a0-0000-4000-8000-0000000000d1',
    email: overrides.email ?? 'invitee@firm.test',
    role: overrides.role ?? ('HOST' as OrgRole),
    status: overrides.status ?? ('PENDING' as const),
    invitedBy: { accountId: testAccount().id, displayName: 'Owner One' },
    createdAt: '2026-06-10T00:00:00.000Z',
    expiresAt: '2026-06-17T00:00:00.000Z',
    statusChangedAt: '2026-06-10T00:00:00.000Z',
  };
}

function listHandler(items = [invitation()]) {
  return http.get('/orgs/{orgId}/invitations', ({ response }) =>
    response(200).json({ items, nextCursor: null }),
  );
}

it('lists invitations and creates one as OWNER (full role picker)', async () => {
  let createBody: unknown = null;
  server.use(
    listHandler(),
    http.post('/orgs/{orgId}/invitations', async ({ request, response }) => {
      createBody = await request.json();
      return response(201).json({
        invitation: invitation({ email: 'new@firm.test' }),
        supersededInvitationId: null,
      });
    }),
  );

  signInAs('OWNER');
  renderPage(<InvitationsPage />);

  expect(await screen.findByText('invitee@firm.test')).toBeInTheDocument();

  // Owner can grant every role, including OWNER/ADMIN (privileged).
  const roleSelect = screen.getByLabelText('Role');
  const options = Array.from(roleSelect.querySelectorAll('option')).map(
    (option) => option.value,
  );
  expect(options).toEqual([
    'OWNER',
    'ADMIN',
    'HOST',
    'ASSISTANT',
    'PARTICIPANT',
    'AUDITOR',
  ]);

  fireEvent.change(screen.getByLabelText('Email address'), {
    target: { value: 'new@firm.test' },
  });
  fireEvent.change(roleSelect, { target: { value: 'HOST' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));

  expect(await screen.findByRole('status')).toHaveTextContent(
    'Invitation sent to new@firm.test.',
  );
  expect(createBody).toEqual({ email: 'new@firm.test', role: 'HOST' });
});

it('hides OWNER/ADMIN from the role picker for an ADMIN actor (matrix)', async () => {
  server.use(listHandler([]));

  signInAs('ADMIN');
  renderPage(<InvitationsPage />);

  const roleSelect = await screen.findByLabelText('Role');
  const options = Array.from(roleSelect.querySelectorAll('option')).map(
    (option) => option.value,
  );
  expect(options).toEqual(['HOST', 'ASSISTANT', 'PARTICIPANT', 'AUDITOR']);
});

it('revokes a pending invitation after confirm', async () => {
  let revokedId: string | null = null;
  server.use(
    listHandler(),
    http.delete(
      '/orgs/{orgId}/invitations/{invitationId}',
      ({ params, response }) => {
        revokedId = params.invitationId;
        return response(204).empty();
      },
    ),
  );

  signInAs('OWNER');
  renderPage(<InvitationsPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

  await waitFor(() =>
    expect(revokedId).toBe('d1e054a0-0000-4000-8000-0000000000d1'),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Invitation revoked.',
  );
});

it('renders the MFA-gate 403 as an enrollment prompt (FR-028)', async () => {
  server.use(
    listHandler([]),
    http.post('/orgs/{orgId}/invitations', ({ response }) =>
      response.untyped(
        apiError(403, 'MFA_ENROLLMENT_REQUIRED', {
          permission: 'invitation:create',
        }),
      ),
    ),
  );

  signInAs('OWNER');
  renderPage(<InvitationsPage />);

  fireEvent.change(await screen.findByLabelText('Email address'), {
    target: { value: 'new@firm.test' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Enroll in two-factor authentication before performing privileged actions.',
  );
  expect(
    screen.getByText(/Enroll in two-factor authentication \(Account/),
  ).toBeInTheDocument();
});

it('renders the typed INVITATION_NOT_PENDING 409 on revoke', async () => {
  server.use(
    listHandler(),
    http.delete('/orgs/{orgId}/invitations/{invitationId}', ({ response }) =>
      response.untyped(apiError(409, 'INVITATION_NOT_PENDING')),
    ),
  );

  signInAs('OWNER');
  renderPage(<InvitationsPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This invitation is no longer open.',
  );
});
