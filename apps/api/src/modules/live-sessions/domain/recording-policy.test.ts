import { describe, expect, it } from 'vitest';

import { isRecordingPolicy, recordingOptInAllowed } from './recording-policy';

describe('043 recording policy gate (INV-7)', () => {
  it('policy off forbids per-session recording opt-in', () => {
    expect(recordingOptInAllowed('off', true)).toBe(false);
    expect(recordingOptInAllowed('off', false)).toBe(true); // never-recording is always allowed
  });

  it('policy optional permits the instructor to opt in', () => {
    expect(recordingOptInAllowed('optional', true)).toBe(true);
    expect(recordingOptInAllowed('optional', false)).toBe(true);
  });

  it('validates the policy string (default-off is the safe value)', () => {
    expect(isRecordingPolicy('off')).toBe(true);
    expect(isRecordingPolicy('optional')).toBe(true);
    expect(isRecordingPolicy('always')).toBe(false);
  });
});
