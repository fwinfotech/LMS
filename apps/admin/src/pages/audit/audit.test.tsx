import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { OrgRole } from '@repo/shared';
import { http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { clearSession, setSession } from '../../hooks/use-auth';
import { AuditPage } from './index';
import { AccessHistoryPage } from '../members/access-history';
import { MembersPage } from '../members';
import { InvitationsPage } from '../invitations';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const MEMBER_ID = 'b6f054a0-0000-4000-8000-00000000000a';
const MEMBER_ACCOUNT_ID = '7d8b54a0-0000-4000-8000-000000000002';

function signInAs(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount({ mfaEnabled: true }),
    membership: { organizationId: ORG_ID, role },
  });
}

const memberEvent = {
  id: 'e0e054a0-0000-4000-8000-0000000000e1',
  action: 'membership.role_changed',
  actor: {
    type: 'ACCOUNT' as const,
    accountId: testAccount().id,
    displayName: 'Owner One',
    kind: 'member' as const,
  },
  target: {
    type: 'membership',
    id: MEMBER_ID,
    accountId: MEMBER_ACCOUNT_ID,
    displayName: 'Member One',
  },
  oldValue: { role: 'HOST' },
  newValue: { role: 'ASSISTANT' },
  correlationId: 'corr-1',
  createdAt: '2026-06-11T10:00:00.000Z',
};

const guestEvent = {
  id: 'e0e054a0-0000-4000-8000-0000000000e2',
  action: 'guest.identified',
  actor: {
    type: 'GUEST' as const,
    guestId: 'f0f054a0-0000-4000-8000-0000000000f1',
    displayName: 'Asha',
    kind: 'guest' as const,
  },
  target: null,
  oldValue: null,
  newValue: null,
  correlationId: 'corr-2',
  createdAt: '2026-06-11T09:00:00.000Z',
};

const erasedEvent = {
  id: 'e0e054a0-0000-4000-8000-0000000000e3',
  action: 'membership.revoked',
  actor: {
    type: 'ACCOUNT' as const,
    displayName: 'Erased user',
    kind: 'member' as const,
  },
  target: null,
  oldValue: null,
  newValue: null,
  correlationId: 'corr-3',
  createdAt: '2026-06-11T08:00:00.000Z',
};

it('renders events with old/new values and actor badges (US7-AS1/AS2)', async () => {
  server.use(
    http.get('/orgs/{orgId}/audit/identity-events', ({ response }) =>
      response(200).json({
        items: [memberEvent, guestEvent, erasedEvent],
        nextCursor: null,
      }),
    ),
  );

  signInAs('AUDITOR');
  renderPage(<AuditPage />);

  expect(
    await screen.findByText('membership.role_changed'),
  ).toBeInTheDocument();
  expect(screen.getByText(/Owner One/)).toBeInTheDocument();
  expect(screen.getByText('{"role":"HOST"}')).toBeInTheDocument();
  expect(screen.getByText('{"role":"ASSISTANT"}')).toBeInTheDocument();
  // FR-038 — guests visually/semantically distinguished.
  expect(screen.getByText('Guest')).toBeInTheDocument();
  // Erased accounts render pseudonymously.
  expect(screen.getByText(/Erased user/)).toBeInTheDocument();
});

it('applies the action filter as a query parameter', async () => {
  const seenActions: string[][] = [];
  server.use(
    http.get(
      '/orgs/{orgId}/audit/identity-events',
      ({ request, response }) => {
        seenActions.push(new URL(request.url).searchParams.getAll('action'));
        return response(200).json({ items: [], nextCursor: null });
      },
    ),
  );

  signInAs('ADMIN');
  renderPage(<AuditPage />);

  await screen.findByText('No events match the filters.');
  fireEvent.change(screen.getByLabelText('Action'), {
    target: { value: 'invitation.accepted' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

  await waitFor(() =>
    expect(seenActions.at(-1)).toEqual(['invitation.accepted']),
  );
});

it('shows the per-member access history filtered by targetAccountId (SC-010)', async () => {
  let targetFilter: string | null = null;
  server.use(
    http.get('/orgs/{orgId}/members', ({ response }) =>
      response(200).json({
        items: [
          {
            id: MEMBER_ID,
            accountId: MEMBER_ACCOUNT_ID,
            displayName: 'Member One',
            email: 'member@firm.test',
            role: 'HOST',
            status: 'ACTIVE',
            mfaEnabled: false,
            createdAt: '2026-06-01T00:00:00.000Z',
            revokedAt: null,
          },
        ],
        nextCursor: null,
      }),
    ),
    http.get(
      '/orgs/{orgId}/audit/identity-events',
      ({ request, response }) => {
        targetFilter = new URL(request.url).searchParams.get(
          'targetAccountId',
        );
        return response(200).json({ items: [memberEvent], nextCursor: null });
      },
    ),
  );

  signInAs('ADMIN');
  renderPage(<AccessHistoryPage />, {
    route: `/members/${MEMBER_ID}/history`,
    path: '/members/:membershipId/history',
  });

  expect(
    await screen.findByText('membership.role_changed'),
  ).toBeInTheDocument();
  expect(targetFilter).toBe(MEMBER_ACCOUNT_ID);
});

it('shows an Auditor zero mutating controls anywhere (US7-AS4, FR-014)', async () => {
  server.use(
    http.get('/orgs/{orgId}/members', ({ response }) =>
      response(200).json({
        items: [
          {
            id: MEMBER_ID,
            accountId: MEMBER_ACCOUNT_ID,
            displayName: 'Member One',
            email: 'member@firm.test',
            role: 'HOST',
            status: 'ACTIVE',
            mfaEnabled: false,
            createdAt: '2026-06-01T00:00:00.000Z',
            revokedAt: null,
          },
        ],
        nextCursor: null,
      }),
    ),
    http.get('/orgs/{orgId}/invitations', ({ response }) =>
      response(200).json({
        items: [
          {
            id: 'd1e054a0-0000-4000-8000-0000000000d1',
            email: 'invitee@firm.test',
            role: 'HOST',
            status: 'PENDING',
            invitedBy: {
              accountId: testAccount().id,
              displayName: 'Owner One',
            },
            createdAt: '2026-06-10T00:00:00.000Z',
            expiresAt: '2026-06-17T00:00:00.000Z',
            statusChangedAt: '2026-06-10T00:00:00.000Z',
          },
        ],
        nextCursor: null,
      }),
    ),
  );

  signInAs('AUDITOR');

  const members = renderPage(<MembersPage />);
  expect(await screen.findByText(/Member One/)).toBeInTheDocument();
  expect(screen.queryAllByRole('button')).toHaveLength(0);
  members.unmount();

  const invitations = renderPage(<InvitationsPage />);
  expect(await screen.findByText('invitee@firm.test')).toBeInTheDocument();
  // Read-only: no create form, no revoke buttons.
  expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Revoke' }),
  ).not.toBeInTheDocument();
  invitations.unmount();
});
