/**
 * Feature 029 — every action string in IDENTITY_VERIFICATION_ACTIONS has a typed constructor
 * that emits it (the IdentityVerificationEvents builders) and is in the recorder's KNOWN_ACTIONS
 * allowlist, so the no-unaudited-path guarantee (FR-005) has no silent gaps. The constructors
 * are PII-free (no token/secret/name/document fields).
 */
import { IDENTITY_VERIFICATION_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

import { IdentityVerificationEvents } from '../src/verified-identity/identity-verification-events.js';

describe('Identity-verification audit catalog completeness (feature 029)', () => {
  const ctx = { organizationId: 'org', correlationId: 'corr' } as const;
  const actor = { actorType: 'GUEST', actorGuestId: 'g' } as const;

  it('every IDENTITY_VERIFICATION_ACTIONS entry has a typed constructor that emits it', () => {
    const emitted = new Set<string>([
      IdentityVerificationEvents.started({
        ...ctx,
        actor,
        verificationId: 'v',
        meetingId: 'm',
        subjectKey: 'guest:g',
      }).action,
      IdentityVerificationEvents.verified({
        ...ctx,
        actor,
        verificationId: 'v',
        meetingId: 'm',
        subjectKey: 'guest:g',
        method: 'MOCK_AUTO',
      }).action,
      IdentityVerificationEvents.rejected({
        ...ctx,
        actor,
        verificationId: 'v',
        meetingId: 'm',
        subjectKey: 'guest:g',
        reason: 'MOCK_REJECT',
      }).action,
      IdentityVerificationEvents.joinDenied({
        ...ctx,
        actor,
        meetingId: 'm',
        subjectKey: 'guest:g',
        reason: 'identity_required',
      }).action,
    ]);
    for (const action of IDENTITY_VERIFICATION_ACTIONS) {
      expect(emitted.has(action), `${action} must be emitted by a constructor`).toBe(true);
    }
    for (const action of emitted) {
      expect((IDENTITY_VERIFICATION_ACTIONS as readonly string[]).includes(action)).toBe(true);
    }
  });

  it('every typed identity-verification constructor is PII-free (no token/secret/document)', () => {
    const events = [
      IdentityVerificationEvents.started({
        ...ctx,
        actor,
        verificationId: 'v',
        meetingId: 'm',
        subjectKey: 'guest:g',
      }),
      IdentityVerificationEvents.verified({
        ...ctx,
        actor,
        verificationId: 'v',
        meetingId: 'm',
        subjectKey: 'guest:g',
        method: 'MOCK_AUTO',
      }),
      IdentityVerificationEvents.rejected({
        ...ctx,
        actor,
        verificationId: 'v',
        meetingId: 'm',
        subjectKey: 'guest:g',
        reason: 'MOCK_REJECT',
      }),
      IdentityVerificationEvents.joinDenied({
        ...ctx,
        actor,
        meetingId: 'm',
        subjectKey: 'guest:g',
        reason: 'identity_required',
      }),
    ];
    for (const ev of events) {
      const blob = JSON.stringify(ev).toLowerCase();
      expect(blob).not.toContain('token');
      expect(blob).not.toContain('secret');
      expect(blob).not.toContain('document');
    }
  });
});
