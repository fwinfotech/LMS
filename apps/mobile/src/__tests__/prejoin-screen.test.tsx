import { fireEvent, screen } from '@testing-library/react-native';
import { renderScreenWithParams } from '../test/test-utils';
import {
  clearDeviceChoice,
  getStoredDeviceChoice,
} from '../lib/media-devices';

/**
 * Feature 004 (US1) — the pre-join device check. No network here (the check is
 * client-only). Covers: the camera-not-mandatory CTA (audio-only when camera is
 * toggled off) and persisting the device choice into the in-memory store so it
 * carries into the room.
 */

import { SessionPrejoinScreen } from '../screens/session/prejoin-screen';

afterEach(() => {
  clearDeviceChoice();
});

it('joins audio-only when the camera is toggled off (camera not mandatory)', () => {
  renderScreenWithParams(SessionPrejoinScreen, {
    meetingId: 'm1',
    token: 'guest-token',
  });

  // Default CTA reflects camera-on.
  expect(screen.getByRole('button', { name: 'Join the session' })).toBeTruthy();

  // Toggle the camera off → the CTA reflects audio-only.
  fireEvent(screen.getByLabelText('Camera'), 'valueChange', false);
  expect(screen.getByRole('button', { name: 'Join audio-only' })).toBeTruthy();
});

it('persists the device choice on proceed', () => {
  renderScreenWithParams(SessionPrejoinScreen, {
    meetingId: 'm1',
    token: 'guest-token',
  });

  fireEvent(screen.getByLabelText('Camera'), 'valueChange', false);
  fireEvent.press(screen.getByRole('button', { name: 'Join audio-only' }));

  // The choice carries into the room via the in-memory device store.
  expect(getStoredDeviceChoice().cameraDisabled).toBe(true);
});
