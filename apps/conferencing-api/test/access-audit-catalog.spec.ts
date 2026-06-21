/**
 * Feature 028 (SC — audit completeness): every action string in MEETING_ACCESS_ACTIONS
 * is emitted by at least one typed constructor in meeting-access-events.ts AND is in the
 * recorder's KNOWN_ACTIONS allowlist, so there is NO silent gap. A pure catalog cross-check
 * (no HTTP) + a recorder allowlist check.
 *
 * INV-PII-FREE-BUILDERS: no meeting-access builder takes (or emits) a passcode, raw token,
 * or re-proof secret — the builders carry ids / labels / before-after state ONLY (FR-007).
 */
import { MEETING_ACCESS_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { MeetingAccessEvents } from '../src/audit/meeting-access-events.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

const ACTOR = { actorType: 'ACCOUNT', actorAccountId: 'a' } as const;
const CTX = { organizationId: 'o', correlationId: 'c' };

describe('Meeting-access audit catalog completeness (feature 028)', () => {
  it('every MEETING_ACCESS_ACTIONS entry is produced by a typed constructor (and none outside the catalog)', () => {
    const produced = new Set<string>([
      MeetingAccessEvents.passcodeSet({ ...CTX, actor: ACTOR, meetingId: 'm', passcodeId: 'p' })
        .action,
      MeetingAccessEvents.passcodeRotated({ ...CTX, actor: ACTOR, meetingId: 'm', passcodeId: 'p' })
        .action,
      MeetingAccessEvents.passcodeRevoked({ ...CTX, actor: ACTOR, meetingId: 'm', passcodeId: 'p' })
        .action,
      MeetingAccessEvents.passcodeRefused({
        organizationId: 'o',
        correlationId: 'c',
        actor: ACTOR,
        joinLinkId: 'l',
        reason: 'r',
      }).action,
      MeetingAccessEvents.bindingCreated({
        ...CTX,
        actor: ACTOR,
        inviteeId: 'i',
        joinLinkId: 'l',
        meetingId: 'm',
      }).action,
      MeetingAccessEvents.bindingConsumed({ ...CTX, actor: ACTOR, joinLinkId: 'l', inviteeId: 'i' })
        .action,
      MeetingAccessEvents.bindingViolation({ ...CTX, actor: ACTOR, joinLinkId: 'l' }).action,
      MeetingAccessEvents.reproofRequired({ ...CTX, actor: ACTOR, joinLinkId: 'l', arrivalId: 'a' })
        .action,
      MeetingAccessEvents.reproofSucceeded({
        ...CTX,
        actor: ACTOR,
        joinLinkId: 'l',
        arrivalId: 'a',
        idempotent: false,
      }).action,
      MeetingAccessEvents.reproofRefused({ ...CTX, actor: ACTOR, joinLinkId: 'l', reason: 'r' })
        .action,
      MeetingAccessEvents.hostGrantPromoted({ ...CTX, actor: ACTOR, grantId: 'g', meetingId: 'm' })
        .action,
      MeetingAccessEvents.hostGrantTransferred({
        ...CTX,
        actor: ACTOR,
        grantId: 'g',
        meetingId: 'm',
        supersededGrantId: null,
      }).action,
      MeetingAccessEvents.hostGrantDenied({ ...CTX, actor: ACTOR, meetingId: 'm', attempted: 'x' })
        .action,
      MeetingAccessEvents.hostGrantConflict({ ...CTX, actor: ACTOR, grantId: 'g', meetingId: 'm' })
        .action,
    ]);
    for (const action of MEETING_ACCESS_ACTIONS) {
      expect(produced.has(action), `no constructor emits ${action}`).toBe(true);
    }
    for (const action of produced) {
      expect((MEETING_ACCESS_ACTIONS as readonly string[]).includes(action)).toBe(true);
    }
  });

  it('the count of MEETING_ACCESS_ACTIONS is exactly 14 (the owned set)', () => {
    expect(MEETING_ACCESS_ACTIONS.length).toBe(14);
  });

  it('INV-PII-FREE-BUILDERS: a passcode/secret smuggled into a builder param never lands on the event payload', () => {
    // The builders accept only typed params (ids/labels/reason); a passcode is not a param.
    // Prove the emitted payloads carry no secret-shaped value.
    const events = [
      MeetingAccessEvents.passcodeSet({ ...CTX, actor: ACTOR, meetingId: 'm', passcodeId: 'p' }),
      MeetingAccessEvents.bindingConsumed({
        ...CTX,
        actor: ACTOR,
        joinLinkId: 'l',
        inviteeId: 'i',
      }),
      MeetingAccessEvents.reproofSucceeded({
        ...CTX,
        actor: ACTOR,
        joinLinkId: 'l',
        arrivalId: 'a',
        idempotent: false,
      }),
    ];
    const serialized = JSON.stringify(events);
    expect(serialized).not.toMatch(/passcode["']?\s*:\s*["'][^"']/i);
    expect(serialized).not.toMatch(/proof["']?\s*:\s*["'][^"']/i);
  });
});

describe('Meeting-access recorder allowlist (feature 028)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('every MEETING_ACCESS_ACTIONS entry passes the recorder KNOWN_ACTIONS allowlist (no throw)', async () => {
    const recorder = h.app.get(AuditRecorder);
    for (const action of MEETING_ACCESS_ACTIONS) {
      await expect(
        recorder.record({
          organizationId: org.orgId,
          actorType: 'SYSTEM',
          action,
          targetType: 'Meeting',
          targetId: 'catalog-check',
          correlationId: 'catalog',
        }),
      ).resolves.toBeUndefined();
    }
  });
});
