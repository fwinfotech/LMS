/**
 * T033 — US2 (SC-002, FR-005): the pure share-authorization resolver. Default-deny:
 * host → always; ALL_PARTICIPANTS → any connected participant; HOST_ONLY/
 * EXPLICIT_GRANT → only with an active grant. isHostAction maps a meeting_host
 * token purpose to a host action. No DB/SDK — pins the default-deny matrix.
 */
import { describe, expect, it } from 'vitest';

import { canStartShare, isHostAction } from '../src/media/screen-share.mappers.js';

describe('canStartShare (T033, FR-005)', () => {
  it('host → always true regardless of mode/grant', () => {
    for (const mode of ['HOST_ONLY', 'EXPLICIT_GRANT', 'ALL_PARTICIPANTS'] as const) {
      expect(
        canStartShare({ callerIsHost: true, permissionMode: mode, hasActiveGrant: false }),
      ).toBe(true);
    }
  });

  it('ALL_PARTICIPANTS → any participant true even without a grant', () => {
    expect(
      canStartShare({
        callerIsHost: false,
        permissionMode: 'ALL_PARTICIPANTS',
        hasActiveGrant: false,
      }),
    ).toBe(true);
  });

  it('HOST_ONLY / EXPLICIT_GRANT → only with an active grant', () => {
    expect(
      canStartShare({ callerIsHost: false, permissionMode: 'HOST_ONLY', hasActiveGrant: false }),
    ).toBe(false);
    expect(
      canStartShare({ callerIsHost: false, permissionMode: 'HOST_ONLY', hasActiveGrant: true }),
    ).toBe(true);
    expect(
      canStartShare({
        callerIsHost: false,
        permissionMode: 'EXPLICIT_GRANT',
        hasActiveGrant: false,
      }),
    ).toBe(false);
    expect(
      canStartShare({
        callerIsHost: false,
        permissionMode: 'EXPLICIT_GRANT',
        hasActiveGrant: true,
      }),
    ).toBe(true);
  });

  it('isHostAction: meeting_host = host; guest_session = non-host', () => {
    expect(isHostAction({ tokenPurpose: 'meeting_host' })).toBe(true);
    expect(isHostAction({ tokenPurpose: 'guest_session' })).toBe(false);
  });
});
