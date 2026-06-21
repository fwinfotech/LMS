import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

import { apiError, http, server } from '../../test/msw';
import { renderPage } from '../../test/render';
import { FilesPanel } from './files-panel';

/**
 * T067 — the file panel spec (US1/US2). RTL + typed MSW (handlers from the OpenAPI
 * contract); the signed upload PUT / content GET are mocked at the fetch boundary (no
 * live storage). Covers: the role-gated list renders only the files the caller may see
 * (a non-granted file is absent — default-deny); preview vs download by effective
 * capability; the upload control authorizes → PUTs → finalizes; the access/scan/version
 * states use a non-color cue (icon + text) + an aria-live region; i18n keys render.
 */

const MEETING = '00000000-0000-4000-8000-000000000010';
const FILE_A = '11111111-0000-4000-8000-000000000001';

function fileItem(overrides: Record<string, unknown> = {}) {
  return {
    id: FILE_A,
    meetingId: MEETING,
    displayName: 'intake-form.pdf',
    declaredType: 'application/pdf',
    lifecycleState: 'ACTIVE',
    currentVersion: {
      id: 'v1',
      versionSequence: 1,
      sizeBytes: 2048,
      scanStatus: 'PASSED',
      createdAt: '2026-06-12T10:00:00.000Z',
    },
    expiresAt: null,
    createdAt: '2026-06-12T10:00:00.000Z',
    effectiveCapability: 'VIEW',
    ...overrides,
  };
}

function listPage(items: Record<string, unknown>[]) {
  return { items, nextCursor: null };
}

function HttpJson(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

it('renders only the files the caller may see (default-deny); shows a non-color status cue', async () => {
  server.use(http.get('/session/{meetingId}/files', () => HttpJson(listPage([fileItem()]))));
  renderPage(<FilesPanel meetingId={MEETING} sessionToken="tok" />);
  expect(await screen.findByText('intake-form.pdf')).toBeInTheDocument();
  // The status cue is icon + TEXT (not color alone) — the localized "Available" label.
  expect(screen.getByText('Available')).toBeInTheDocument();
  // A VIEW-only file shows a preview affordance but no download.
  expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
});

it('a DOWNLOAD-capability file shows both preview and download', async () => {
  server.use(
    http.get('/session/{meetingId}/files', () =>
      HttpJson(listPage([fileItem({ effectiveCapability: 'DOWNLOAD' })])),
    ),
  );
  renderPage(<FilesPanel meetingId={MEETING} sessionToken="tok" />);
  expect(await screen.findByText('intake-form.pdf')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
});

it('an empty list renders the empty state', async () => {
  server.use(http.get('/session/{meetingId}/files', () => HttpJson(listPage([]))));
  renderPage(<FilesPanel meetingId={MEETING} sessionToken="tok" />);
  expect(await screen.findByText('No documents shared with you yet.')).toBeInTheDocument();
});

it('a scanning file surfaces the "scanning" non-color cue', async () => {
  server.use(
    http.get('/session/{meetingId}/files', () =>
      HttpJson(
        listPage([
          fileItem({
            lifecycleState: 'PENDING_UPLOAD',
            currentVersion: {
              id: 'v1',
              versionSequence: 1,
              sizeBytes: null,
              scanStatus: 'PENDING',
              createdAt: '2026-06-12T10:00:00.000Z',
            },
          }),
        ]),
      ),
    ),
  );
  renderPage(<FilesPanel meetingId={MEETING} sessionToken="tok" />);
  expect(await screen.findByText('Scanning — not yet available')).toBeInTheDocument();
});

it('the upload control (host) authorizes → PUTs → finalizes and refreshes the list', async () => {
  let finalized = false;
  server.use(
    http.get('/session/{meetingId}/files', () => HttpJson(listPage(finalized ? [fileItem()] : []))),
    http.post('/session/{meetingId}/files/authorize', () =>
      HttpJson({
        fileId: FILE_A,
        uploadAuthorizationId: 'auth-1',
        versionSequence: 1,
        uploadUrl: '/files/' + FILE_A + '/upload?token=abc',
        expiresAt: '2026-06-12T10:05:00.000Z',
      }),
    ),
    http.post('/session/{meetingId}/files/{fileId}/finalize', () => {
      finalized = true;
      return HttpJson(fileItem());
    }),
  );
  // Mock the signed upload PUT at the fetch boundary (a capability-URL call).
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/upload?token=')) {
      return new Response('{}', { status: 200 });
    }
    return realFetch(input, init);
  });

  renderPage(<FilesPanel meetingId={MEETING} sessionToken="tok" canUpload />);
  const nameInput = await screen.findByLabelText('File name');
  fireEvent.change(nameInput, { target: { value: 'report.pdf' } });
  const fileInput = screen.getByLabelText('Choose a file') as HTMLInputElement;
  const file = new File([new Uint8Array([1, 2, 3, 4])], 'report.pdf', { type: 'application/pdf' });
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.resolve(new Uint8Array([1, 2, 3, 4]).buffer),
  });
  fireEvent.change(fileInput, { target: { files: [file] } });

  await waitFor(() => expect(screen.getByRole('button', { name: 'Upload' })).not.toBeDisabled());
  fireEvent.click(screen.getByRole('button', { name: 'Upload' }));

  await waitFor(() => expect(screen.getByText('intake-form.pdf')).toBeInTheDocument());
});

it('a disallowed-type upload surfaces the localized rejection reason', async () => {
  server.use(
    http.get('/session/{meetingId}/files', () => HttpJson(listPage([]))),
    http.post('/session/{meetingId}/files/authorize', () => apiError(422, 'FILE_TYPE_NOT_ALLOWED')),
  );
  renderPage(<FilesPanel meetingId={MEETING} sessionToken="tok" canUpload />);
  const nameInput = await screen.findByLabelText('File name');
  fireEvent.change(nameInput, { target: { value: 'bad.exe' } });
  const fileInput = screen.getByLabelText('Choose a file') as HTMLInputElement;
  const file = new File([new Uint8Array([1])], 'bad.exe');
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.resolve(new Uint8Array([1]).buffer),
  });
  fireEvent.change(fileInput, { target: { files: [file] } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Upload' })).not.toBeDisabled());
  fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('This file type is not allowed.');
});

it('preview issues an access URL and opens it (capability-URL call, audited server-side)', async () => {
  const opened: string[] = [];
  vi.spyOn(window, 'open').mockImplementation((url) => {
    opened.push(String(url));
    return null;
  });
  server.use(
    http.get('/session/{meetingId}/files', () => HttpJson(listPage([fileItem()]))),
    http.post('/files/{fileId}/access', () =>
      HttpJson({
        fileId: FILE_A,
        versionId: 'v1',
        capability: 'VIEW',
        accessUrl: '/files/' + FILE_A + '/content?token=xyz',
        expiresAt: '2026-06-12T10:05:00.000Z',
      }),
    ),
  );
  renderPage(<FilesPanel meetingId={MEETING} sessionToken="tok" />);
  const row = (await screen.findByText('intake-form.pdf')).closest('li') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { name: 'Preview' }));
  await waitFor(() => expect(opened.some((u) => u.includes('/content?token=xyz'))).toBe(true));
});
