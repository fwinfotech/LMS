import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  ok,
  fail,
  renderScreenWithParams,
} from '../test/test-utils';
import { clearGuestToken, storeGuestToken } from '../context/guest-store';

/**
 * Feature 010 — the session files list (US1/US2). The api-client is mocked at the
 * boundary. Covers: the role-gated list renders each file with lifecycle + the
 * caller's capability as TEXT (never color-only); the empty state; a typed 403
 * surfaces by code; and the row routes to detail. The session token is the
 * in-memory guest token (set per test).
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => ({ navigate: mockNavigate }),
  };
});

import { FilesScreen } from '../screens/records/files-screen';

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

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  mockNavigate.mockReset();
  clearGuestToken();
});

it('renders the role-gated list with lifecycle + capability as text', async () => {
  storeGuestToken('guest-token');
  mockGet.mockResolvedValue(ok({ items: [fileItem()], nextCursor: null }));

  renderScreenWithParams(FilesScreen, { meetingId: 'm1' });

  expect(await screen.findByText('Intake form.pdf')).toBeTruthy();
  expect(screen.getByText(/Available/)).toBeTruthy();
  expect(screen.getByText(/View and download/)).toBeTruthy();
});

it('shows the empty state when no files are granted', async () => {
  storeGuestToken('guest-token');
  mockGet.mockResolvedValue(ok({ items: [], nextCursor: null }));

  renderScreenWithParams(FilesScreen, { meetingId: 'm1' });

  expect(
    await screen.findByText('No files are shared with you for this session.'),
  ).toBeTruthy();
});

it('surfaces a typed 403 by code', async () => {
  storeGuestToken('guest-token');
  mockGet.mockResolvedValue(fail(403, 'FILE_ACCESS_DENIED'));

  renderScreenWithParams(FilesScreen, { meetingId: 'm1' });

  await waitFor(() =>
    expect(screen.getByText(/FILE_ACCESS_DENIED/)).toBeTruthy(),
  );
});

it('routes to the file detail on a row press', async () => {
  storeGuestToken('guest-token');
  mockGet.mockResolvedValue(ok({ items: [fileItem()], nextCursor: null }));

  renderScreenWithParams(FilesScreen, { meetingId: 'm1' });

  fireEvent.press(await screen.findByText('Intake form.pdf'));

  expect(mockNavigate).toHaveBeenCalledWith('FileDetail', {
    meetingId: 'm1',
    fileId: 'f1',
  });
});

it('prompts to sign in when there is no session token', () => {
  renderScreenWithParams(FilesScreen, { meetingId: 'm1' });

  expect(
    screen.getByText('Join the session to view its files.'),
  ).toBeTruthy();
});
