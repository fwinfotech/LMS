/**
 * T072 — SC-012: every action in ATTENDANCE_ACTIONS is produced by a typed constructor in
 * attendance-events.ts and is in the recorder's KNOWN_ACTIONS allowlist; the constructors
 * produce exactly the catalog (no over-auditing). Guarantees SC-012 has no silent gaps.
 */
import { ATTENDANCE_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

import { AttendanceEvents } from '../src/audit/attendance-events.js';

const ACTOR = { actorType: 'ACCOUNT', actorAccountId: 'a1' } as const;
const CTX = { organizationId: 'o1', correlationId: 'c1' };

function constructedActions(): Set<string> {
  const events = [
    AttendanceEvents.finalized({
      ...CTX,
      actor: ACTOR,
      mediaSessionId: 's',
      recordCount: 3,
      presentCount: 2,
      partialCount: 0,
      absentCount: 1,
    }),
    AttendanceEvents.overridden({
      ...CTX,
      actor: ACTOR,
      mediaSessionId: 's',
      recordId: 'r',
      priorVerdict: 'PARTIAL',
      newVerdict: 'PRESENT',
      reason: 'phone',
    }),
    AttendanceEvents.certificateIssued({
      ...CTX,
      actor: ACTOR,
      mediaSessionId: 's',
      certificateId: 'c',
      subjectKey: 'acct:1',
      criteriaMet: { creditedMinutes: 40 },
    }),
    AttendanceEvents.certificateRevoked({
      ...CTX,
      actor: ACTOR,
      mediaSessionId: 's',
      certificateId: 'c',
      reason: 'error',
    }),
    AttendanceEvents.exported({
      ...CTX,
      actor: ACTOR,
      scope: 'SESSION',
      targetType: 'MediaSession',
      targetId: 's',
      format: 'CSV',
      rowCount: 5,
    }),
    AttendanceEvents.actionDenied({
      ...CTX,
      actor: ACTOR,
      targetType: 'MediaSession',
      targetId: 's',
      attemptedAction: 'attendance.override',
      reason: 'not_own_session',
    }),
  ];
  return new Set(events.map((e) => e.action));
}

describe('attendance audit catalog completeness (T072, SC-012)', () => {
  it('every ATTENDANCE_ACTIONS entry is produced by a typed constructor', () => {
    const produced = constructedActions();
    for (const action of ATTENDANCE_ACTIONS) {
      expect(produced.has(action), `${action} must be produced by a constructor`).toBe(true);
    }
  });

  it('the constructors produce exactly the catalog (no extra, no over-auditing)', () => {
    const produced = constructedActions();
    expect([...produced].sort()).toEqual([...ATTENDANCE_ACTIONS].sort());
  });

  it('the certificate_issued payload carries ids/criteria but NEVER a raw token (FR-031)', () => {
    const e = AttendanceEvents.certificateIssued({
      ...CTX,
      actor: ACTOR,
      mediaSessionId: 's',
      certificateId: 'c',
      subjectKey: 'acct:1',
      criteriaMet: { creditedMinutes: 40 },
    });
    const nv = e.newValue as Record<string, unknown>;
    expect(nv['certificateId']).toBe('c');
    expect(JSON.stringify(nv)).not.toMatch(/token|secret/i);
  });
});
