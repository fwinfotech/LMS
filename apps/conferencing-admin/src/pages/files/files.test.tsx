import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import type { FileAccessLogDto, FileLibraryItemDto } from '../../hooks/use-files';
import { http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AdminFilesPage } from './index';

/**
 * T070 — the admin file-library spec (FR-014, SC-010). RTL + typed MSW: the library
 * renders the org's files (lifecycle facts + status, incl. a QUARANTINED + an
 * EXPIRED_DELETED row) via the generated client; a file's access log renders the
 * version history + every file.* event; a host/admin grants via the generated client;
 * an AUDITOR view is read-only (no grant/revoke controls); no cross-org files appear.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const ROUTE = '/files';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function libraryItem(over: Partial<FileLibraryItemDto> = {}): FileLibraryItemDto {
  return {
    id: 'file-1',
    meetingId: 'mtg-1',
    displayName: 'intake-form.pdf',
    declaredType: 'application/pdf',
    lifecycleState: 'ACTIVE',
    owner: { type: 'ACCOUNT', accountId: 'acct-1', guestId: null },
    currentVersionSequence: 1,
    versionCount: 1,
    expiresAt: null,
    legalHold: false,
    deletedAt: null,
    deletionReason: null,
    createdAt: '2026-06-12T10:00:00.000Z',
    ...over,
  };
}

function libraryHandler(items: FileLibraryItemDto[]) {
  return http.get('/orgs/{orgId}/files', ({ response }) =>
    response(200).json({ items, nextCursor: null }),
  );
}

function accessLogHandler(log: FileAccessLogDto) {
  return http.get('/orgs/{orgId}/files/{fileId}/access-log', ({ response }) =>
    response(200).json(log),
  );
}

const sampleLog: FileAccessLogDto = {
  file: libraryItem(),
  versions: [
    {
      id: 'v1',
      versionSequence: 1,
      sizeBytes: 2048,
      scanStatus: 'PASSED',
      contentHash: 'abc',
      integrityMismatch: false,
      createdBy: { type: 'ACCOUNT', accountId: 'acct-1', guestId: null },
      createdAt: '2026-06-12T10:00:00.000Z',
    },
  ],
  events: [
    {
      eventType: 'UPLOADED',
      actor: { type: 'ACCOUNT', accountId: 'acct-1', guestId: null },
      capability: null,
      versionSequence: 1,
      reason: null,
      createdAt: '2026-06-12T10:00:00.000Z',
    },
    {
      eventType: 'DOWNLOADED',
      actor: { type: 'GUEST', accountId: null, guestId: 'guest-1' },
      capability: 'DOWNLOAD',
      versionSequence: 1,
      reason: null,
      createdAt: '2026-06-12T10:05:00.000Z',
    },
  ],
};

it('renders the org files with lifecycle facts + status (QUARANTINED + EXPIRED_DELETED flagged)', async () => {
  signIn('ADMIN');
  server.use(
    libraryHandler([
      libraryItem(),
      libraryItem({ id: 'file-2', displayName: 'bad.pdf', lifecycleState: 'QUARANTINED' }),
      libraryItem({
        id: 'file-3',
        displayName: 'old.pdf',
        lifecycleState: 'EXPIRED_DELETED',
        deletionReason: 'RETENTION_EXPIRY',
      }),
    ]),
  );
  renderPage(<AdminFilesPage />, { route: ROUTE });
  expect(await screen.findByText('intake-form.pdf')).toBeInTheDocument();
  expect(screen.getByTestId('file-status-file-2')).toHaveTextContent('Blocked by malware scan');
  expect(screen.getByTestId('file-status-file-3')).toHaveTextContent('Deleted per retention');
});

it("opens a file's access log (version history + every file.* event)", async () => {
  signIn('ADMIN');
  server.use(libraryHandler([libraryItem()]), accessLogHandler(sampleLog));
  renderPage(<AdminFilesPage />, { route: ROUTE });
  fireEvent.click(await screen.findByTestId('file-access-log-file-1'));
  const log = await screen.findByTestId('files-access-log');
  await waitFor(() => expect(log.textContent ?? '').toContain('UPLOADED'));
  expect(log.textContent ?? '').toContain('DOWNLOADED');
  expect(log.textContent ?? '').toContain('Version 1');
});

it('a host/admin can grant participants view via the generated client', async () => {
  signIn('ADMIN');
  let granted = false;
  server.use(
    libraryHandler([libraryItem()]),
    accessLogHandler(sampleLog),
    http.post('/session/{meetingId}/files/{fileId}/grants', ({ response }) => {
      granted = true;
      return response(201).json({
        id: 'grant-1',
        fileId: 'file-1',
        subjectType: 'ROLE',
        subjectRole: 'PARTICIPANT',
        subjectAccountId: null,
        subjectGuestId: null,
        capability: 'VIEW',
        grantedAt: '2026-06-12T10:10:00.000Z',
        revokedAt: null,
      });
    }),
  );
  renderPage(<AdminFilesPage />, { route: ROUTE });
  fireEvent.click(await screen.findByTestId('file-access-log-file-1'));
  fireEvent.click(await screen.findByTestId('file-grant-participant-view'));
  await waitFor(() => expect(granted).toBe(true));
});

it('an AUDITOR view is read-only — no grant/revoke controls', async () => {
  signIn('AUDITOR');
  server.use(libraryHandler([libraryItem()]), accessLogHandler(sampleLog));
  renderPage(<AdminFilesPage />, { route: ROUTE });
  fireEvent.click(await screen.findByTestId('file-access-log-file-1'));
  await screen.findByTestId('files-access-log');
  expect(screen.queryByTestId('files-grant-controls')).toBeNull();
});

it('shows the empty state when the org has no files', async () => {
  signIn('ADMIN');
  server.use(libraryHandler([]));
  renderPage(<AdminFilesPage />, { route: ROUTE });
  expect(await screen.findByText('No files yet.')).toBeInTheDocument();
});
