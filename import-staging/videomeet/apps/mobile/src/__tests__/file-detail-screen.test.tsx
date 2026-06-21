import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  ok,
  fail,
  renderScreenWithParams,
  testAccount,
} from '../test/test-utils';
import { clearGuestToken, storeGuestToken } from '../context/guest-store';
import { clearSession, setSession } from '../context/session-store';

/**
 * Feature 010 — the file detail / preview affordance / version history screen
 * (US2). The api-client is mocked at the boundary. Covers: the metadata + the
 * caller's capability render as TEXT (never color-only); a VIEW preview issues a
 * signed, LOGGED access URL and surfaces it; the DOWNLOAD affordance is
 * capability-gated (absent on a VIEW-only file, present + issuable on a
 * DOWNLOAD file); and version history degrades gracefully on a typed 403.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ navigate: jest.fn() }),
  };
});

import { FileDetailScreen } from '../screens/records/file-detail-screen';

function fileItem(over: Record<string, unknown> = {}) {
  return {
    id: 'f1',
    meetingId: 'm1',
    displayName: 'Intake form.pdf',
    declaredType: 'application/pdf',
    lifecycleState: 'ACTIVE',
    currentVersion: {
      id: 'v1',
      versionSequence: 1,
      sizeBytes: 2048,
      scanStatus: 'PASSED',
      createdAt: '2026-06-01T00:00:00.000Z',
    },
    expiresAt: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    effectiveCapability: 'DOWNLOAD',
    ...over,
  };
}

function accessLog(over: Record<string, unknown> = {}) {
  return {
    fileId: 'f1',
    versions: [
      {
        id: 'v1',
        versionSequence: 1,
        sizeBytes: 2048,
        scanStatus: 'PASSED',
        createdAt: '2026-06-01T00:00:00.000Z',
      },
    ],
    entries: [],
    ...over,
  };
}

/** The list GET resolves the file; the access-log GET resolves the versions. */
function routeApi(args: {
  list: ReturnType<typeof ok> | ReturnType<typeof fail>;
  log: ReturnType<typeof ok> | ReturnType<typeof fail>;
}) {
  mockGet.mockImplementation((path: string) => {
    if (path.includes('access-log')) return Promise.resolve(args.log);
    return Promise.resolve(args.list);
  });
}

function signInOrg() {
  setSession({
    accessToken: 'a',
    refreshToken: null,
    account: testAccount(),
    membership: { organizationId: 'org-1', role: 'HOST' },
  });
}

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  clearGuestToken();
  clearSession();
});

it('renders the metadata and the caller capability as text', async () => {
  storeGuestToken('guest-token');
  signInOrg();
  routeApi({
    list: ok({ items: [fileItem()], nextCursor: null }),
    log: ok(accessLog()),
  });

  renderScreenWithParams(FileDetailScreen, { meetingId: 'm1', fileId: 'f1' });

  expect(await screen.findByText('Intake form.pdf')).toBeTruthy();
  expect(screen.getByText('application/pdf')).toBeTruthy();
  expect(screen.getByText('Available')).toBeTruthy();
  expect(screen.getByText('View and download')).toBeTruthy();
});

it('issues a logged access URL on preview', async () => {
  storeGuestToken('guest-token');
  signInOrg();
  routeApi({
    list: ok({ items: [fileItem()], nextCursor: null }),
    log: ok(accessLog()),
  });
  mockPost.mockResolvedValue(ok({ accessUrl: '/files/f1/content?sig=abc' }));

  renderScreenWithParams(FileDetailScreen, { meetingId: 'm1', fileId: 'f1' });

  fireEvent.press(await screen.findByRole('button', { name: 'Open preview' }));

  await waitFor(() => expect(mockPost).toHaveBeenCalled());
  const call = mockPost.mock.calls[0];
  expect(call?.[0]).toBe('/files/{fileId}/access');
  const opts = call?.[1] as { body: { capability: string } };
  expect(opts.body.capability).toBe('VIEW');
  expect(
    await screen.findByText(
      'A secure link was issued and the access was logged.',
    ),
  ).toBeTruthy();
});

it('offers download only when the capability allows it', async () => {
  storeGuestToken('guest-token');
  signInOrg();
  routeApi({
    list: ok({
      items: [fileItem({ effectiveCapability: 'VIEW' })],
      nextCursor: null,
    }),
    log: ok(accessLog()),
  });

  renderScreenWithParams(FileDetailScreen, { meetingId: 'm1', fileId: 'f1' });

  expect(await screen.findByRole('button', { name: 'Open preview' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
});

it('issues a download access URL when the capability allows it', async () => {
  storeGuestToken('guest-token');
  signInOrg();
  routeApi({
    list: ok({ items: [fileItem()], nextCursor: null }),
    log: ok(accessLog()),
  });
  mockPost.mockResolvedValue(ok({ accessUrl: '/files/f1/content?sig=dl' }));

  renderScreenWithParams(FileDetailScreen, { meetingId: 'm1', fileId: 'f1' });

  fireEvent.press(await screen.findByRole('button', { name: 'Download' }));

  await waitFor(() => expect(mockPost).toHaveBeenCalled());
  const opts = mockPost.mock.calls[0]?.[1] as { body: { capability: string } };
  expect(opts.body.capability).toBe('DOWNLOAD');
});

it('renders the version history rows', async () => {
  storeGuestToken('guest-token');
  signInOrg();
  routeApi({
    list: ok({ items: [fileItem()], nextCursor: null }),
    log: ok(accessLog()),
  });

  renderScreenWithParams(FileDetailScreen, { meetingId: 'm1', fileId: 'f1' });

  expect(await screen.findByText('Version 1')).toBeTruthy();
  expect(screen.getByText(/Scan passed/)).toBeTruthy();
});

it('degrades version history gracefully on a typed 403', async () => {
  storeGuestToken('guest-token');
  signInOrg();
  routeApi({
    list: ok({ items: [fileItem()], nextCursor: null }),
    log: fail(403, 'FILE_READ_FORBIDDEN'),
  });

  renderScreenWithParams(FileDetailScreen, { meetingId: 'm1', fileId: 'f1' });

  expect(
    await screen.findByText(
      'Version history is available to organization admins.',
    ),
  ).toBeTruthy();
});
