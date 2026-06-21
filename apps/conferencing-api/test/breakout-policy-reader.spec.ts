/**
 * T067 — US8 (SC-010, FR-019/FR-020): the BreakoutPolicyReader read-through against
 * stubbed ports. It returns exactly the parent posture the seams report (recording/
 * consent) + the parent 005 share mode (read); with the default adapters it returns
 * the safe non-weakening default; it exposes NO setter (read-through only — it cannot
 * weaken the parent). The share-mode read is stubbed via a minimal prisma double.
 */
import { describe, expect, it } from 'vitest';

import { BreakoutPolicyReader } from '../src/breakout/breakout-policy.reader.js';
import {
  type ConsentInheritancePort,
  NoConsentInheritanceAdapter,
} from '../src/breakout/consent-inheritance.port.js';
import {
  NoRecordingInheritanceAdapter,
  type RecordingInheritancePort,
} from '../src/breakout/recording-inheritance.port.js';

/** A minimal prisma double exposing only screenShareState.findFirst. */
function prismaWithShareMode(mode: string | null) {
  return {
    screenShareState: {
      findFirst: async () => (mode === null ? null : { permissionMode: mode }),
    },
  } as never;
}

const recordingActive: RecordingInheritancePort = {
  recordingStateFor: async () => ({ recordingActive: true }),
};
const consentRequired: ConsentInheritancePort = {
  consentStateFor: async () => ({ consentRequired: true }),
};

describe('BreakoutPolicyReader (T067, SC-010/FR-019/FR-020)', () => {
  it('returns exactly the parent posture the seams report + the parent share mode', async () => {
    const reader = new BreakoutPolicyReader(
      prismaWithShareMode('EXPLICIT_GRANT'),
      recordingActive,
      consentRequired,
    );
    const policy = await reader.readInheritedPolicy({
      meetingId: 'm1',
      organizationId: 'o1',
      mediaSessionId: 's1',
    });
    expect(policy).toEqual({
      recordingActive: true,
      consentRequired: true,
      sharePermissionMode: 'EXPLICIT_GRANT',
    });
  });

  it('with the default adapters + no share state, returns the safe non-weakening default', async () => {
    const reader = new BreakoutPolicyReader(
      prismaWithShareMode(null),
      new NoRecordingInheritanceAdapter(),
      new NoConsentInheritanceAdapter(),
    );
    const policy = await reader.readInheritedPolicy({
      meetingId: 'm1',
      organizationId: 'o1',
      mediaSessionId: 's1',
    });
    expect(policy).toEqual({
      recordingActive: false,
      consentRequired: false,
      sharePermissionMode: 'HOST_ONLY',
    });
  });

  it('exposes no setter (read-through only — it cannot weaken the parent)', () => {
    const reader = new BreakoutPolicyReader(
      prismaWithShareMode(null),
      new NoRecordingInheritanceAdapter(),
      new NoConsentInheritanceAdapter(),
    );
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(reader));
    // No write/set method exists on the reader.
    expect(methods.some((m) => /set|write|update|weaken/i.test(m))).toBe(false);
  });
});
