import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { ok, fail, renderWithProviders } from '../test/test-utils';

/**
 * Feature 008 — the recording indicator (visible to ALL) + the host record toggle
 * with the consent-prompt flow. The api-client is mocked at the boundary. Covers:
 * the always-visible indicator when recording is active (non-color cue + label);
 * the host consent-prompt-before-start; and the CONSENT_NOT_SATISFIED refusal.
 */

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockPut = jest.fn();
const mockDelete = jest.fn();
jest.mock('../lib/api-client', () => ({
  apiClient: {
    GET: (...args: unknown[]) => mockGet(...args),
    POST: (...args: unknown[]) => mockPost(...args),
    PATCH: (...args: unknown[]) => mockPatch(...args),
    PUT: (...args: unknown[]) => mockPut(...args),
    DELETE: (...args: unknown[]) => mockDelete(...args),
  },
}));

import { RecordingIndicator } from '../components/session/recording-indicator';
import { RecordingControls } from '../components/session/recording-controls';

const get = mockGet;
const post = mockPost;

afterEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
});

it('shows the indicator with a non-color label when recording is active (US1)', async () => {
  get.mockResolvedValue(
    ok({ recordingActive: true, activeRecordingId: 'rec-1', consentNoticeKey: null }),
  );

  renderWithProviders(
    <RecordingIndicator meetingId="m1" sessionToken="guest-token" />,
  );

  // The label is present (the cue is glyph + text, never color alone).
  expect(await screen.findByText('Recording')).toBeTruthy();
});

it('does not show the indicator when recording is inactive', async () => {
  get.mockResolvedValue(
    ok({ recordingActive: false, activeRecordingId: null, consentNoticeKey: null }),
  );

  renderWithProviders(
    <RecordingIndicator meetingId="m1" sessionToken="guest-token" />,
  );

  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(screen.queryByText('Recording')).toBeNull();
});

it('prompts for consent before the host starts recording (US2)', async () => {
  get.mockResolvedValue(
    ok({ recordingActive: false, activeRecordingId: null, consentNoticeKey: null }),
  );
  post.mockResolvedValue(
    ok({ id: 'rec-1', meetingId: 'm1', state: 'ACTIVE', startedAt: '2026-06-20T10:00:00.000Z' }),
  );

  renderWithProviders(
    <RecordingControls meetingId="m1" sessionToken="host-token" canRecord />,
  );

  fireEvent.press(await screen.findByRole('button', { name: 'Start recording' }));

  // The consent notice appears BEFORE any start is committed.
  expect(screen.getByText('Recording consent')).toBeTruthy();
  expect(post).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole('button', { name: 'Confirm and record' }));

  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/session/{meetingId}/recording/start',
      expect.objectContaining({ body: { sessionToken: 'host-token' } }),
    ),
  );
});

it('surfaces CONSENT_NOT_SATISFIED on a refused start (US2)', async () => {
  get.mockResolvedValue(
    ok({ recordingActive: false, activeRecordingId: null, consentNoticeKey: null }),
  );
  post.mockResolvedValue(fail(403, 'CONSENT_NOT_SATISFIED'));

  renderWithProviders(
    <RecordingControls meetingId="m1" sessionToken="host-token" canRecord />,
  );

  fireEvent.press(await screen.findByRole('button', { name: 'Start recording' }));
  fireEvent.press(screen.getByRole('button', { name: 'Confirm and record' }));

  expect(
    await screen.findByText('Recording cannot start until consent is satisfied.'),
  ).toBeTruthy();
});

it('hides the host controls entirely for a non-host', () => {
  get.mockResolvedValue(
    ok({ recordingActive: false, activeRecordingId: null, consentNoticeKey: null }),
  );

  const { toJSON } = renderWithProviders(
    <RecordingControls meetingId="m1" sessionToken="guest-token" canRecord={false} />,
  );

  expect(screen.queryByRole('button', { name: 'Start recording' })).toBeNull();
  expect(toJSON()).toBeNull();
});
