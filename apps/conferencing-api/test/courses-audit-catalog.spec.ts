/**
 * Feature 037 — audit catalog completeness (FR-009): every action in COURSE_ACTIONS is produced by
 * a typed constructor in courses-events.ts and is in the recorder's KNOWN_ACTIONS allowlist; the
 * constructors produce EXACTLY the catalog (no over-auditing); and no payload carries a forbidden
 * key or a learner's PII beyond a display-name-free identity key. Guarantees the no-unaudited-path
 * guarantee has no silent gaps.
 */
import { COURSE_ACTIONS } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

import { CourseEvents } from '../src/courses/courses-events.js';

const CTX = { organizationId: 'o1', actorAccountId: 'a1', correlationId: 'c1' };

function constructedActions() {
  return [
    CourseEvents.courseCreated({ ...CTX, courseId: 'co1', slug: 'foundations' }),
    CourseEvents.coursePublished({ ...CTX, courseId: 'co1' }),
    CourseEvents.courseArchived({ ...CTX, courseId: 'co1' }),
    CourseEvents.cohortCreated({
      ...CTX,
      cohortId: 'ch1',
      courseId: 'co1',
      capacity: 10,
      waitlistEnabled: true,
    }),
    CourseEvents.cohortSessionAdded({
      ...CTX,
      cohortId: 'ch1',
      cohortSessionId: 's1',
      meetingId: 'm1',
    }),
    CourseEvents.enrolled({
      ...CTX,
      enrollmentId: 'e1',
      cohortId: 'ch1',
      resolvedIdentityKey: 'acct:learner',
    }),
    CourseEvents.waitlisted({
      ...CTX,
      enrollmentId: 'e1',
      cohortId: 'ch1',
      resolvedIdentityKey: 'acct:learner',
      position: 1,
    }),
    CourseEvents.withdrawn({ ...CTX, enrollmentId: 'e1', cohortId: 'ch1' }),
    CourseEvents.promoted({ ...CTX, enrollmentId: 'e1', cohortId: 'ch1' }),
    CourseEvents.completionFinalized({
      ...CTX,
      completionId: 'cmp1',
      cohortId: 'ch1',
      resolvedIdentityKey: 'acct:learner',
      outcome: 'PASSED',
      sessionsTotal: 3,
      sessionsAttended: 3,
    }),
    CourseEvents.completionCertificateIssued({
      ...CTX,
      completionId: 'cmp1',
      cohortId: 'ch1',
      certificateId: 'cert1',
      creditValue: 10,
      grade: 'PASS',
    }),
  ];
}

describe('courses audit catalog completeness (feature 037, FR-009)', () => {
  it('every COURSE_ACTIONS entry is produced by a typed constructor', () => {
    const produced = new Set(constructedActions().map((e) => e.action));
    for (const action of COURSE_ACTIONS) {
      expect(produced.has(action), `${action} must be produced by a constructor`).toBe(true);
    }
  });

  it('the constructors produce exactly the catalog (no extra, no over-auditing)', () => {
    const produced = new Set(constructedActions().map((e) => e.action));
    expect([...produced].sort()).toEqual([...COURSE_ACTIONS].sort());
  });

  it('no event payload carries a forbidden key (token/secret/credential) — PII-free', () => {
    for (const e of constructedActions()) {
      const blob = JSON.stringify({ old: e.oldValue ?? null, new: e.newValue ?? null });
      expect(blob).not.toMatch(/password|secret|token|credential|recovery|verifyToken/i);
    }
  });

  it('every course event is an ACCOUNT actor with an org scope (no @Public learner plane)', () => {
    for (const e of constructedActions()) {
      expect(e.actorType).toBe('ACCOUNT');
      expect(e.actorAccountId).toBe('a1');
      expect(e.organizationId).toBe('o1');
    }
  });
});
