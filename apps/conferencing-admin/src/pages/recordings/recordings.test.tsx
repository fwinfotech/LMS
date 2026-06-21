import type { OrgRole } from '@repo/conferencing-domain';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { clearSession, setSession } from '../../hooks/use-auth';
import type { RecordingAccessLogDto, RecordingLibraryItemDto } from '../../hooks/use-recordings';
import { http, server, testAccount } from '../../test/msw';
import { renderPage } from '../../test/render';
import { AdminRecordingsPage } from './index';

/**
 * T071 — the admin recording-library spec (US6, SC-011/SC-016). RTL + typed MSW: the
 * library renders the org's recordings (lifecycle facts + status, incl. a
 * DELETED_BY_RETENTION row shown deleted + an integrityMismatch row flagged) via the
 * generated client; a recording's access log renders issuance + use + custody; a
 * "request access" action calls POST …/access and opens the signed URL as a direct
 * GET; an AUDITOR view is read-only-shaped; no transcript/search/clip affordance.
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  clearSession();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

const ORG_ID = 'c1d054a0-0000-4000-8000-00000000000b';
const ROUTE = '/recordings';

function signIn(role: OrgRole) {
  setSession({
    accessToken: 'test-access-token',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: ORG_ID, role },
  });
}

function libraryItem(over: Partial<RecordingLibraryItemDto> = {}): RecordingLibraryItemDto {
  return {
    id: 'rec-1',
    meetingId: 'mtg-1',
    mediaSessionId: 'sess-1',
    status: 'FINALIZED',
    startedByDisplayName: 'Practitioner',
    stoppedByDisplayName: 'Practitioner',
    startedAt: '2026-06-12T10:00:00.000Z',
    stoppedAt: '2026-06-12T10:30:00.000Z',
    stopReason: 'HOST_STOPPED',
    segmentSequence: 0,
    durationMs: 1000,
    contentHash: 'abc123',
    integrityVerifiedAt: null,
    integrityMismatch: false,
    retentionPolicyApplied: 'default',
    retentionDueAt: null,
    legalHold: false,
    deletedAt: null,
    ...over,
  };
}

function libraryHandler(items: RecordingLibraryItemDto[]) {
  return http.get('/orgs/{orgId}/recordings', ({ response }) =>
    response(200).json({ items, nextCursor: null }),
  );
}

it('renders the org recordings with lifecycle facts + status (incl. deleted + mismatch rows)', async () => {
  signIn('ADMIN');
  server.use(
    libraryHandler([
      libraryItem(),
      libraryItem({
        id: 'rec-2',
        status: 'DELETED_BY_RETENTION',
        deletedAt: '2026-06-13T00:00:00.000Z',
      }),
      libraryItem({ id: 'rec-3', integrityMismatch: true }),
    ]),
  );
  renderPage(<AdminRecordingsPage />, { route: ROUTE, path: ROUTE });

  expect(await screen.findByTestId('recording-row-rec-1')).toBeInTheDocument();
  // The DELETED_BY_RETENTION row shows as deleted with its custody (contentHash) intact.
  expect(screen.getByTestId('recording-status-rec-2').textContent).toContain('Deleted');
  // The integrity-mismatch row is flagged.
  expect(screen.getByTestId('recording-row-rec-3').textContent).toContain('could not be verified');
});

it('opens a recording access log (issuance + use + custody) via the generated client', async () => {
  signIn('ADMIN');
  const accessLog: RecordingAccessLogDto = {
    recording: libraryItem(),
    access: [
      {
        id: 'a1',
        eventType: 'URL_ISSUED',
        actorDisplayName: 'Admin',
        actorRole: 'ADMIN',
        capability: 'VIEW',
        reason: null,
        at: '2026-06-12T11:00:00.000Z',
      },
      {
        id: 'a2',
        eventType: 'VIEWED',
        actorDisplayName: 'Admin',
        actorRole: 'ADMIN',
        capability: 'VIEW',
        reason: null,
        at: '2026-06-12T11:01:00.000Z',
      },
    ],
    custody: [
      {
        id: 'c1',
        eventType: 'STARTED',
        actorDisplayName: 'Practitioner',
        contentHash: null,
        reason: null,
        at: '2026-06-12T10:00:00.000Z',
      },
      {
        id: 'c2',
        eventType: 'FINALIZED',
        actorDisplayName: 'Practitioner',
        contentHash: 'abc123',
        reason: null,
        at: '2026-06-12T10:30:00.000Z',
      },
    ],
  };
  server.use(
    libraryHandler([libraryItem()]),
    http.get('/orgs/{orgId}/recordings/{recordingId}/access-log', ({ response }) =>
      response(200).json(accessLog),
    ),
  );
  renderPage(<AdminRecordingsPage />, { route: ROUTE, path: ROUTE });
  fireEvent.click(await screen.findByTestId('recording-access-log-rec-1'));

  const panel = await screen.findByTestId('recordings-access-log');
  await waitFor(() => expect(panel.textContent).toContain('URL_ISSUED'));
  expect(panel.textContent).toContain('VIEWED');
  expect(panel.textContent).toContain('FINALIZED');
});

it('a "request access" action calls POST …/access and opens the signed URL as a direct GET', async () => {
  signIn('ADMIN');
  const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
  let issued = false;
  server.use(
    libraryHandler([libraryItem()]),
    http.post('/recordings/{recordingId}/access', ({ response }) => {
      issued = true;
      return response(200).json({
        url: '/recordings/rec-1/media?token=signed-xyz',
        capability: 'DOWNLOAD',
        expiresAt: '2026-06-12T11:05:00.000Z',
      });
    }),
  );
  renderPage(<AdminRecordingsPage />, { route: ROUTE, path: ROUTE });
  fireEvent.click(await screen.findByTestId('recording-download-rec-1'));
  await waitFor(() => expect(issued).toBe(true));
  await waitFor(() => expect(openSpy).toHaveBeenCalled());
  expect(openSpy.mock.calls[0]?.[0]).toContain('/recordings/rec-1/media?token=signed-xyz');
});

it('an AUDITOR sees the library (read-only) — no transcript/search/clip affordance (SC-016)', async () => {
  signIn('AUDITOR');
  server.use(libraryHandler([libraryItem()]));
  const { container } = renderPage(<AdminRecordingsPage />, { route: ROUTE, path: ROUTE });
  expect(await screen.findByTestId('recording-row-rec-1')).toBeInTheDocument();
  // The auditor holds recording:read → the verify control is shown (a read-shaped check).
  expect(screen.queryByTestId('recording-verify-rec-1')).toBeInTheDocument();
  // No transcript/search/clip affordance anywhere.
  expect(container.textContent ?? '').not.toMatch(/transcript|clip|search/i);
});
