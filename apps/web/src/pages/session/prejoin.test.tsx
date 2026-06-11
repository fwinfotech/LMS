import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderPage } from '../../test/render';
import { storeGuestToken, clearStoredGuestToken } from '../../hooks/use-guest';

/**
 * T033 — pre-join device-test spec (SC-001/SC-014). The pre-join renders a camera
 * preview, a live mic input-level indicator, and a speaker test; selecting
 * devices persists the choice (localStorage) so it carries into the room; a
 * participant who lacks a camera can still proceed (audio-only). The
 * media-devices boundary is mocked — no real media. WCAG: the level meter has a
 * non-color textual cue and controls are keyboard-operable.
 */

const enumerateDevices = vi.fn();
const getPreviewStream = vi.fn();

vi.mock('../../lib/media-devices', async () => {
  const actual = await vi.importActual<typeof import('../../lib/media-devices')>(
    '../../lib/media-devices',
  );
  return {
    ...actual,
    enumerateDevices: () => enumerateDevices(),
    getPreviewStream: () => getPreviewStream(),
    stopStream: () => undefined,
  };
});

beforeEach(() => {
  localStorage.clear();
  storeGuestToken('guest-session-token');
  enumerateDevices.mockResolvedValue({
    cameras: [{ deviceId: 'cam1', kind: 'videoinput', label: 'Front Camera', groupId: '' }],
    microphones: [{ deviceId: 'mic1', kind: 'audioinput', label: 'Built-in Mic', groupId: '' }],
    speakers: [{ deviceId: 'spk1', kind: 'audiooutput', label: 'Speaker', groupId: '' }],
  });
  getPreviewStream.mockResolvedValue(null); // no real stream in tests
});

afterEach(() => {
  clearStoredGuestToken();
  vi.clearAllMocks();
});

async function loadPrejoin() {
  const { SessionPrejoinPage } = await import('./prejoin');
  return renderPage(<SessionPrejoinPage />, {
    route: '/session/m1/prejoin',
    path: '/session/:meetingId/prejoin',
  });
}

it('renders a camera preview, a live mic level indicator, and a speaker test (SC-001)', async () => {
  await loadPrejoin();
  await waitFor(() => expect(enumerateDevices).toHaveBeenCalled());
  // The mic input-level indicator is present with a non-color textual cue.
  expect(screen.getByText(/Input level:/i)).toBeInTheDocument();
  // The speaker-test control is keyboard-operable (a button).
  expect(screen.getByRole('button', { name: /test sound/i })).toBeInTheDocument();
});

it('lists enumerated devices in the camera/mic/speaker pickers', async () => {
  await loadPrejoin();
  await waitFor(() =>
    expect(screen.getByRole('option', { name: 'Front Camera' })).toBeInTheDocument(),
  );
  expect(screen.getByRole('option', { name: 'Built-in Mic' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Speaker' })).toBeInTheDocument();
});

it('persists the device choice to localStorage when a device is selected (carries into the room)', async () => {
  const { fireEvent } = await import('@testing-library/react');
  await loadPrejoin();
  await waitFor(() => expect(screen.getByText('Front Camera')).toBeInTheDocument());
  const cameraSelect = screen.getByLabelText('Camera');
  fireEvent.change(cameraSelect, { target: { value: 'cam1' } });
  const stored = JSON.parse(localStorage.getItem('videomeet.media-devices') ?? '{}');
  expect(stored.videoDeviceId).toBe('cam1');
});

it('lets a participant with no camera proceed audio-only (camera not mandatory, SC-014)', async () => {
  enumerateDevices.mockResolvedValue({ cameras: [], microphones: [], speakers: [] });
  await loadPrejoin();
  // The proceed button is shown even without a camera (audio-only path).
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /audio only/i })).toBeInTheDocument(),
  );
});
