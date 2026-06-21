import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderScreenWithParams } from '../test/test-utils';
import { clearGuestToken, storeGuestToken } from '../context/guest-store';

/**
 * Feature 010 — file upload (US1). The document-picker (native boundary) is mocked
 * in jest (the RN analogue of apps/web mocking the browser File input); the
 * api-client authorize/finalize and the direct PUT are mocked at their boundaries.
 * Covers: the "picker unavailable" affordance on a null pick; the full pick →
 * authorize → PUT → finalize success path; and a typed 403 on authorize.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
  },
}));

const mockPick = jest.fn();
jest.mock('../lib/document-picker', () => ({
  pickDocument: () => mockPick(),
}));

const mockPut = jest.fn();
jest.mock('../hooks/use-files', () => {
  const actual = jest.requireActual('../hooks/use-files');
  return {
    ...actual,
    putFileBytes: (...args: unknown[]) => mockPut(...args),
  };
});

import { FileUploadScreen } from '../screens/records/file-upload-screen';

const picked = {
  name: 'notes.pdf',
  mimeType: 'application/pdf',
  size: 1024,
  bytes: new ArrayBuffer(8),
};

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  mockPick.mockReset();
  mockPut.mockReset();
  clearGuestToken();
});

it('shows the picker-unavailable note when no file is picked', async () => {
  storeGuestToken('host-token');
  mockPick.mockResolvedValue(null);

  renderScreenWithParams(FileUploadScreen, { meetingId: 'm1' });

  fireEvent.press(screen.getByRole('button', { name: 'Choose a file' }));

  expect(
    await screen.findByText(
      'File picking runs on your device — choose a file when you open this on a phone.',
    ),
  ).toBeTruthy();
});

it('uploads via authorize → PUT → finalize and announces success', async () => {
  storeGuestToken('host-token');
  mockPick.mockResolvedValue(picked);
  mockPost.mockImplementation((path: string) => {
    if (path.endsWith('/authorize')) {
      return Promise.resolve(
        ok({
          fileId: 'f1',
          uploadAuthorizationId: 'auth-1',
          versionSequence: 1,
          uploadUrl: '/files/f1/upload?sig=x',
          expiresAt: '2026-06-20T10:00:00.000Z',
        }),
      );
    }
    // finalize
    return Promise.resolve(
      ok({
        id: 'f1',
        meetingId: 'm1',
        displayName: 'notes.pdf',
        declaredType: 'application/pdf',
        lifecycleState: 'ACTIVE',
        currentVersion: null,
        expiresAt: null,
        createdAt: '2026-06-01T00:00:00.000Z',
      }),
    );
  });
  mockPut.mockResolvedValue({ ok: true, status: 200 });

  renderScreenWithParams(FileUploadScreen, { meetingId: 'm1' });

  fireEvent.press(screen.getByRole('button', { name: 'Choose a file' }));
  await screen.findByText('Selected: notes.pdf');

  fireEvent.press(screen.getByRole('button', { name: 'Upload' }));

  expect(
    await screen.findByText(
      'File uploaded. It will appear once the scan passes.',
    ),
  ).toBeTruthy();
  expect(mockPut).toHaveBeenCalledWith('/files/f1/upload?sig=x', picked.bytes);
});

it('surfaces a typed 403 when authorize is denied', async () => {
  storeGuestToken('guest-token');
  mockPick.mockResolvedValue(picked);
  mockPost.mockResolvedValue(fail(403, 'FILE_UPLOAD_NOT_PERMITTED'));

  renderScreenWithParams(FileUploadScreen, { meetingId: 'm1' });

  fireEvent.press(screen.getByRole('button', { name: 'Choose a file' }));
  await screen.findByText('Selected: notes.pdf');
  fireEvent.press(screen.getByRole('button', { name: 'Upload' }));

  await waitFor(() =>
    expect(screen.getByText(/FILE_UPLOAD_NOT_PERMITTED/)).toBeTruthy(),
  );
});
