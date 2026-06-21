import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import { http, server, testAccount, testAuditEvent } from '../../test/msw';
import { renderPage } from '../../test/render';
import { InvitationsPage } from '../invitations';
import { MembersPage } from '../members';
import { AccessHistoryPage } from '../members/access-history';
import { AuditPage } from './index';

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

const memberEvent = testAuditEvent({
  id: 'e0e054a0-0000-4000-8000-0000000000e1',
  sequence: 10,
  action: 'membership.role_changed',
  actor: {
    type: 'ACCOUNT',
    accountId: testAccount().id,
    displayName: 'Owner One',
    kind: 'member',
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
});

const guestEvent = testAuditEvent({
  id: 'e0e054a0-0000-4000-8000-0000000000e2',
  sequence: 9,
  action: 'guest.identified',
  actor: {
    type: 'GUEST',
    guestId: 'f0f054a0-0000-4000-8000-0000000000f1',
    displayName: 'Asha',
    kind: 'guest',
  },
  target: null,
  oldValue: null,
  newValue: null,
  correlationId: 'corr-2',
  createdAt: '2026-06-11T09:00:00.000Z',
});

const erasedEvent = testAuditEvent({
  id: 'e0e054a0-0000-4000-8000-0000000000e3',
  sequence: 8,
  action: 'membership.revoked',
  actor: { type: 'ACCOUNT', displayName: 'Erased user', kind: 'member' },
  target: null,
  oldValue: null,
  newValue: null,
  correlationId: 'corr-3',
  createdAt: '2026-06-11T08:00:00.000Z',
});

it('renders events with old/new values, actor badges, and the chain sequence', async () => {
  server.use(
    http.get('/orgs/{orgId}/audit/events', ({ response }) =>
      response(200).json({
        items: [memberEvent, guestEvent, erasedEvent],
        nextCursor: null,
      }),
    ),
  );

  signInAs('AUDITOR');
  renderPage(<AuditPage />);

  expect(await screen.findByText('membership.role_changed')).toBeInTheDocument();
  expect(screen.getByText(/Owner One/)).toBeInTheDocument();
  expect(screen.getByText('{"role":"HOST"}')).toBeInTheDocument();
  // the chain sequence is shown
  expect(screen.getByText('#10')).toBeInTheDocument();
  // FR-038 — guests visually/semantically distinguished.
  expect(screen.getByText('Guest')).toBeInTheDocument();
  // Erased accounts render pseudonymously.
  expect(screen.getByText(/Erased user/)).toBeInTheDocument();
});

it('applies the session/meeting/action filters as query parameters', async () => {
  const seen: { action: string[]; sessionRef: string | null; meetingRef: string | null }[] = [];
  server.use(
    http.get('/orgs/{orgId}/audit/events', ({ request, response }) => {
      const url = new URL(request.url);
      seen.push({
        action: url.searchParams.getAll('action'),
        sessionRef: url.searchParams.get('sessionRef'),
        meetingRef: url.searchParams.get('meetingRef'),
      });
      return response(200).json({ items: [], nextCursor: null });
    }),
  );

  signInAs('ADMIN');
  renderPage(<AuditPage />);

  await screen.findByText('No events match the filters.');
  fireEvent.change(screen.getByLabelText('Action'), {
    target: { value: 'recording.viewed' },
  });
  fireEvent.change(screen.getByLabelText('Session reference'), {
    target: { value: 'sess-1' },
  });
  fireEvent.change(screen.getByLabelText('Meeting reference'), {
    target: { value: 'meet-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

  await waitFor(() => {
    const last = seen.at(-1);
    expect(last?.action).toEqual(['recording.viewed']);
    expect(last?.sessionRef).toBe('sess-1');
    expect(last?.meetingRef).toBe('meet-1');
  });
});

it('the Export button triggers the export request and a JSON download', async () => {
  let exportHit = false;
  const clickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => undefined);
  // jsdom lacks URL.createObjectURL
  Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:x', writable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, writable: true });

  server.use(
    http.get('/orgs/{orgId}/audit/events', ({ response }) =>
      response(200).json({ items: [memberEvent], nextCursor: null }),
    ),
    http.get('/orgs/{orgId}/audit/events/export', ({ response }) => {
      exportHit = true;
      return response(200).json({
        exportedAt: '2026-06-12T10:00:00.000Z',
        organizationId: ORG_ID,
        filter: {},
        verification: {
          chainScope: 'ORGANIZATION',
          organizationId: ORG_ID,
          intact: true,
          lastVerifiedSequence: 10,
          checkedAt: '2026-06-12T10:00:00.000Z',
        },
        events: [memberEvent],
      });
    }),
  );

  signInAs('ADMIN');
  renderPage(<AuditPage />);
  await screen.findByText('membership.role_changed');
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));

  await waitFor(() => expect(exportHit).toBe(true));
  await waitFor(() => expect(clickSpy).toHaveBeenCalled());
  clickSpy.mockRestore();
});

it('paginates with Load more, appending without duplicates', async () => {
  let page = 0;
  server.use(
    http.get('/orgs/{orgId}/audit/events', ({ response }) => {
      page += 1;
      return page === 1
        ? response(200).json({ items: [memberEvent], nextCursor: 'cursor-1' })
        : response(200).json({ items: [guestEvent], nextCursor: null });
    }),
  );

  signInAs('ADMIN');
  renderPage(<AuditPage />);
  await screen.findByText('membership.role_changed');
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('guest.identified')).toBeInTheDocument();
  // the first page's item is still present (appended, not replaced)
  expect(screen.getByText('membership.role_changed')).toBeInTheDocument();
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
    http.get('/orgs/{orgId}/audit/identity-events', ({ request, response }) => {
      targetFilter = new URL(request.url).searchParams.get('targetAccountId');
      return response(200).json({ items: [memberEvent], nextCursor: null });
    }),
  );

  signInAs('ADMIN');
  renderPage(<AccessHistoryPage />, {
    route: `/members/${MEMBER_ID}/history`,
    path: '/members/:membershipId/history',
  });

  expect(await screen.findByText('membership.role_changed')).toBeInTheDocument();
  expect(targetFilter).toBe(MEMBER_ACCOUNT_ID);
});

it('shows an Auditor zero mutating controls anywhere (FR-014)', async () => {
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
            invitedBy: { accountId: testAccount().id, displayName: 'Owner One' },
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
  expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument();
  invitations.unmount();
});
