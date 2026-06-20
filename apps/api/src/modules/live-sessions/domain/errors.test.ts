import { describe, expect, it } from 'vitest';

import {
  InvalidSessionStateError,
  JoinWindowClosedError,
  RecordingConsentRequiredError,
  RecordingNotPermittedError,
  SessionForbiddenError,
} from './errors';

describe('043 typed domain errors → kind + machine code', () => {
  it('SessionForbiddenError is forbidden (403)', () => {
    const e = new SessionForbiddenError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('LIVE_SESSION_FORBIDDEN');
  });

  it('JoinWindowClosedError is a conflict (409) carrying joinState + opensAt', () => {
    const opensAt = new Date('2026-07-01T09:45:00.000Z');
    const e = new JoinWindowClosedError('not_yet_open', opensAt);
    expect(e.kind).toBe('conflict');
    expect(e.code).toBe('LIVE_SESSION_WINDOW_CLOSED');
    expect(e.joinState).toBe('not_yet_open');
    expect(e.opensAt).toBe(opensAt);
    expect(e.details).toContainEqual({ field: 'joinState', message: 'not_yet_open' });
    expect(e.details).toContainEqual({ field: 'opensAt', message: opensAt.toISOString() });
  });

  it('InvalidSessionStateError maps to 409 invalid_state_transition', () => {
    const e = new InvalidSessionStateError();
    expect(e.kind).toBe('invalid_state_transition');
    expect(e.code).toBe('LIVE_SESSION_INVALID_STATE');
  });

  it('RecordingNotPermittedError is a conflict (409)', () => {
    const e = new RecordingNotPermittedError();
    expect(e.kind).toBe('conflict');
    expect(e.code).toBe('LIVE_RECORDING_NOT_PERMITTED');
  });

  it('RecordingConsentRequiredError is consent_required (403) with a DISTINCT code from enrollment', () => {
    const e = new RecordingConsentRequiredError();
    expect(e.kind).toBe('consent_required');
    expect(e.code).toBe('LIVE_RECORDING_CONSENT_REQUIRED');
    expect(e.code).not.toBe('LIVE_SESSION_FORBIDDEN');
  });
});
