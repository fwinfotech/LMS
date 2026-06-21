/**
 * Feature 037 — EDUCATION courses, cohorts & enrollment. Safety invariants (named LOUDLY):
 *   NO-CERTIFICATE-BEFORE-COMPLETION — a completion certificate is REFUSED until real 013
 *                                      attendance meets the rule (outcome=PASSED), then succeeds.
 *   ENROLLMENT-IDEMPOTENT            — enrolling the same learner twice → one row (no duplicate).
 *   CAPACITY-BOUNDED                 — an enroll over capacity (no waitlist) → 409 COHORT_FULL.
 *   WAITLIST-FIFO-PROMOTE            — over-capacity with a waitlist → WAITLISTED; a withdraw
 *                                      promotes the FIFO head to ENROLLED.
 *   COMPLETION-APPEND-ONLY           — a CohortCompletion refuses UPDATE (outcome) + DELETE.
 *   TENANT-ISOLATED                  — org B never sees/manages org A's courses/cohorts → 404.
 *   DEFAULT-DENY                     — a non-course:manage role is refused manage; AUDITOR reads only.
 * (The completion-rule math is proven separately in cohort-completion-rule.evaluator.test.ts.)
 *
 * Attendance is seeded directly at the DB layer (a MediaSession + effective-PRESENT
 * AttendanceRecord rows for the cohort session's minted meeting) so the completion derivation runs
 * over REAL 013 rows without driving the brittle full media-join flow. Unique keys per test
 * (randomUUID) — the shared DB is NEVER reset.
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';

interface CourseHandles {
  courseId: string;
  cohortId: string;
}

describe('EDUCATION courses, cohorts & enrollment (feature 037)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  /** Create a PUBLISHED course + an OPEN cohort owned by the org owner. */
  async function publishedCourseWithCohort(
    opts: { capacity: number; waitlistEnabled?: boolean; allSessionsRule?: boolean } = {
      capacity: 5,
    },
  ): Promise<CourseHandles> {
    const create = await api(h, 'POST', `/orgs/${org.orgId}/courses`, {
      token: org.owner.accessToken,
      body: {
        slug: `course-${randomUUID().slice(0, 8)}`,
        title: 'Mindfulness Foundations',
        creditValue: 10,
        certificateExpiryDays: 365,
        // SAFE_DEFAULT (omit rule) ⇒ every session attended; otherwise an explicit min.
        ...(opts.allSessionsRule === false ? { completionRule: { minSessionsAttended: 1 } } : {}),
      },
    });
    expect(create.status).toBe(201);
    const courseId = create.body['id'] as string;

    const publish = await api(h, 'POST', `/orgs/${org.orgId}/courses/${courseId}/publish`, {
      token: org.owner.accessToken,
      body: {},
    });
    expect(publish.status).toBe(200);

    const cohort = await api(h, 'POST', `/orgs/${org.orgId}/courses/${courseId}/cohorts`, {
      token: org.owner.accessToken,
      body: {
        slug: `cohort-${randomUUID().slice(0, 8)}`,
        title: 'Spring 2026',
        capacity: opts.capacity,
        waitlistEnabled: opts.waitlistEnabled ?? false,
      },
    });
    expect(cohort.status).toBe(201);
    return { courseId, cohortId: cohort.body['id'] as string };
  }

  async function addSession(cohortId: string): Promise<{ sessionId: string; meetingId: string }> {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/courses/cohorts/${cohortId}/sessions`, {
      token: org.owner.accessToken,
      body: {
        title: `Session ${randomUUID().slice(0, 6)}`,
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        durationMinutes: 60,
      },
    });
    expect(res.status).toBe(201);
    return { sessionId: res.body['id'] as string, meetingId: res.body['meetingId'] as string };
  }

  /** Seed an effective-PRESENT AttendanceRecord for a learner on a session's minted meeting. */
  async function seedPresent(
    prisma: PrismaClient,
    meetingId: string,
    organizationId: string,
    identityKey: string,
    displayName: string,
  ): Promise<void> {
    const session = await prisma.mediaSession.create({
      data: {
        organizationId,
        meetingId,
        roomName: `room-${randomUUID()}`,
        startedAt: new Date(Date.now() - 60 * 60_000),
        endedAt: new Date(),
      },
    });
    await prisma.vmAttendanceRecord.create({
      data: {
        organizationId,
        mediaSessionId: session.id,
        meetingId,
        resolvedIdentityKey: identityKey,
        displayName,
        creditedDurationSec: 3600,
        effectiveLengthSec: 3600,
        derivedVerdict: 'PRESENT',
        correlationId: randomUUID(),
      },
    });
  }

  // --- ENROLLMENT-IDEMPOTENT -------------------------------------------------

  it('ENROLLMENT-IDEMPOTENT: enrolling the same learner twice yields one row', async () => {
    const { cohortId } = await publishedCourseWithCohort({ capacity: 5 });
    const learnerAccountId = randomUUID();
    const body = { accountId: learnerAccountId, displayName: 'Asha' };
    const first = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments`,
      {
        token: org.owner.accessToken,
        body,
      },
    );
    expect(first.status).toBe(201);
    const second = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments`,
      {
        token: org.owner.accessToken,
        body,
      },
    );
    expect([200, 201]).toContain(second.status);
    expect(second.body['id']).toBe(first.body['id']);
    const count = await h.prisma.vmEnrollment.count({
      where: { cohortId, resolvedIdentityKey: `acct:${learnerAccountId}` },
    });
    expect(count).toBe(1);
  });

  // --- CAPACITY-BOUNDED ------------------------------------------------------

  it('CAPACITY-BOUNDED: an enroll over capacity with no waitlist → 409 COHORT_FULL', async () => {
    const { cohortId } = await publishedCourseWithCohort({ capacity: 1, waitlistEnabled: false });
    const a = await api(h, 'POST', `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments`, {
      token: org.owner.accessToken,
      body: { accountId: randomUUID(), displayName: 'First' },
    });
    expect(a.status).toBe(201);
    expect(a.body['status']).toBe('ENROLLED');
    const b = await api(h, 'POST', `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments`, {
      token: org.owner.accessToken,
      body: { accountId: randomUUID(), displayName: 'Second' },
    });
    expect(b.status).toBe(409);
    expect(b.body['code']).toBe('COHORT_FULL');
    const enrolled = await h.prisma.vmEnrollment.count({ where: { cohortId, status: 'ENROLLED' } });
    expect(enrolled).toBe(1);
  });

  // --- WAITLIST-FIFO-PROMOTE -------------------------------------------------

  it('WAITLIST-FIFO-PROMOTE: over-capacity → WAITLISTED; a withdraw promotes the FIFO head', async () => {
    const { cohortId } = await publishedCourseWithCohort({ capacity: 1, waitlistEnabled: true });
    const first = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments`,
      {
        token: org.owner.accessToken,
        body: { accountId: randomUUID(), displayName: 'Enrolled' },
      },
    );
    expect(first.body['status']).toBe('ENROLLED');
    const waitlisted = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments`,
      {
        token: org.owner.accessToken,
        body: { accountId: randomUUID(), displayName: 'Waiting' },
      },
    );
    expect(waitlisted.status).toBe(201);
    expect(waitlisted.body['status']).toBe('WAITLISTED');
    expect(waitlisted.body['waitlistPosition']).toBe(1);

    // Withdraw the enrolled learner → the FIFO head is promoted to ENROLLED.
    const withdraw = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments/${first.body['id']}/withdraw`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(withdraw.status).toBe(200);
    const promoted = await h.prisma.vmEnrollment.findUniqueOrThrow({
      where: { id: waitlisted.body['id'] as string },
    });
    expect(promoted.status).toBe('ENROLLED');
    expect(promoted.waitlistPosition).toBeNull();
  });

  // --- NO-CERTIFICATE-BEFORE-COMPLETION --------------------------------------

  it('NO-CERTIFICATE-BEFORE-COMPLETION: a cert is refused until attendance meets the rule, then succeeds', async () => {
    const { cohortId } = await publishedCourseWithCohort({ capacity: 5 });
    const { meetingId } = await addSession(cohortId);
    const learnerAccountId = randomUUID();
    const enroll = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments`,
      {
        token: org.owner.accessToken,
        body: { accountId: learnerAccountId, displayName: 'Learner' },
      },
    );
    expect(enroll.status).toBe(201);

    // FINALIZE with NO attendance → FAILED (SAFE_DEFAULT requires every session attended).
    const failFinalize = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/completions/finalize`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(failFinalize.status).toBe(200);
    expect(failFinalize.body['evaluated']).toBe(1);
    expect(failFinalize.body['failed']).toBe(1);
    const failedCompletion = (failFinalize.body['items'] as { id: string; outcome: string }[])[0]!;
    expect(failedCompletion.outcome).toBe('FAILED');

    // Issuing a certificate for the FAILED completion is REFUSED (NO-CERTIFICATE-BEFORE-COMPLETION).
    const refused = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/completions/${failedCompletion.id}/certificate`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(refused.status).toBe(409);
    expect(refused.body['code']).toBe('COMPLETION_NOT_PASSED');
    const noCerts = await h.prisma.cohortCompletion.findFirstOrThrow({
      where: { id: failedCompletion.id },
    });
    expect(noCerts.certificateId).toBeNull();

    // Now seed REAL effective-PRESENT attendance for the learner on the session's meeting.
    await seedPresent(h.prisma, meetingId, org.orgId, `acct:${learnerAccountId}`, 'Learner');

    // A NEW cohort run is required (the first cohort is COMPLETED + the completion is append-only).
    const fresh = await publishedCourseWithCohort({ capacity: 5 });
    const freshSession = await addSession(fresh.cohortId);
    const freshLearner = randomUUID();
    await api(h, 'POST', `/orgs/${org.orgId}/courses/cohorts/${fresh.cohortId}/enrollments`, {
      token: org.owner.accessToken,
      body: { accountId: freshLearner, displayName: 'Pass Learner' },
    });
    await seedPresent(
      h.prisma,
      freshSession.meetingId,
      org.orgId,
      `acct:${freshLearner}`,
      'Pass Learner',
    );

    const passFinalize = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${fresh.cohortId}/completions/finalize`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(passFinalize.status).toBe(200);
    expect(passFinalize.body['passed']).toBe(1);
    const passed = (passFinalize.body['items'] as { id: string; outcome: string }[])[0]!;
    expect(passed.outcome).toBe('PASSED');

    // NOW the completion certificate issues (credit + expiry carried; verify URL returned once).
    const issued = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${fresh.cohortId}/completions/${passed.id}/certificate`,
      { token: org.owner.accessToken, body: {} },
    );
    expect(issued.status).toBe(201);
    expect(issued.body['certificateId']).toBeTruthy();
    expect(issued.body['creditValue']).toBe(10);
    expect(issued.body['certificateExpiresAt']).toBeTruthy();
    expect(issued.body['verifyUrl']).toContain('/verify/certificates/');

    // The verify URL confirms the certificate on the UNCHANGED 013 public surface.
    const token = (issued.body['verifyUrl'] as string).split('/').pop() as string;
    const verify = await api(h, 'GET', `/verify/certificates/${token}`, {});
    expect(verify.status).toBe(200);

    // Re-issue is idempotent — the same certificate id, mints nothing new.
    const reissue = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${fresh.cohortId}/completions/${passed.id}/certificate`,
      { token: org.owner.accessToken, body: {} },
    );
    expect([200, 201]).toContain(reissue.status);
    expect(reissue.body['certificateId']).toBe(issued.body['certificateId']);
    const certCount = await h.prisma.cohortCompletion.findFirstOrThrow({
      where: { id: passed.id },
    });
    expect(certCount.certificateId).toBe(issued.body['certificateId']);
  });

  // --- COMPLETION-APPEND-ONLY ------------------------------------------------

  it('COMPLETION-APPEND-ONLY: a CohortCompletion refuses an outcome UPDATE and a DELETE', async () => {
    const { cohortId } = await publishedCourseWithCohort({ capacity: 5 });
    await addSession(cohortId);
    const learner = randomUUID();
    await api(h, 'POST', `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments`, {
      token: org.owner.accessToken,
      body: { accountId: learner, displayName: 'AppendOnly' },
    });
    const finalize = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/completions/finalize`,
      { token: org.owner.accessToken, body: {} },
    );
    const completionId = (finalize.body['items'] as { id: string }[])[0]!.id;

    // Direct DB UPDATE of the immutable outcome is refused by the column-level trigger.
    await expect(
      h.prisma.cohortCompletion.update({
        where: { id: completionId },
        data: { outcome: 'PASSED' },
      }),
    ).rejects.toThrow(/immutable|append-only|refused/i);

    // Direct DB DELETE is refused.
    await expect(h.prisma.cohortCompletion.delete({ where: { id: completionId } })).rejects.toThrow(
      /append-only|refused/i,
    );
  });

  // --- TENANT-ISOLATED -------------------------------------------------------

  it("TENANT-ISOLATED: org B cannot read or manage org A's cohort → 404", async () => {
    const { cohortId } = await publishedCourseWithCohort({ capacity: 5 });
    const orgB = await createOrgWithOwner(h);

    const read = await api(h, 'GET', `/orgs/${orgB.orgId}/courses/cohorts/${cohortId}`, {
      token: orgB.owner.accessToken,
    });
    expect(read.status).toBe(404);

    const enroll = await api(
      h,
      'POST',
      `/orgs/${orgB.orgId}/courses/cohorts/${cohortId}/enrollments`,
      { token: orgB.owner.accessToken, body: { accountId: randomUUID(), displayName: 'Sneaky' } },
    );
    expect(enroll.status).toBe(404);
  });

  // --- DEFAULT-DENY ----------------------------------------------------------

  it('DEFAULT-DENY: a PARTICIPANT cannot manage; an AUDITOR reads but cannot manage', async () => {
    const { courseId, cohortId } = await publishedCourseWithCohort({ capacity: 5 });
    const participant = await addMember(h, org, 'PARTICIPANT');
    const auditor = await addMember(h, org, 'AUDITOR');

    // PARTICIPANT holds NO course permission → 403 on read AND manage.
    const pRead = await api(h, 'GET', `/orgs/${org.orgId}/courses`, {
      token: participant.accessToken,
    });
    expect(pRead.status).toBe(403);
    const pManage = await api(h, 'POST', `/orgs/${org.orgId}/courses/${courseId}/cohorts`, {
      token: participant.accessToken,
      body: { slug: `x-${randomUUID().slice(0, 8)}`, title: 'X', capacity: 1 },
    });
    expect(pManage.status).toBe(403);

    // AUDITOR holds course:read (reads) but NOT course:manage (refused 403).
    const aRead = await api(h, 'GET', `/orgs/${org.orgId}/courses`, { token: auditor.accessToken });
    expect(aRead.status).toBe(200);
    const aReadCohort = await api(h, 'GET', `/orgs/${org.orgId}/courses/cohorts/${cohortId}`, {
      token: auditor.accessToken,
    });
    expect(aReadCohort.status).toBe(200);
    const aManage = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/cohorts/${cohortId}/enrollments`,
      { token: auditor.accessToken, body: { accountId: randomUUID(), displayName: 'No' } },
    );
    expect(aManage.status).toBe(403);
  });

  // --- HOST OWN-SCOPE --------------------------------------------------------

  it("HOST-OWN-SCOPE: a HOST sees/manages only its own cohorts (another instructor's → 404)", async () => {
    const hostA = await addMember(h, org, 'HOST');
    const hostB = await addMember(h, org, 'HOST');
    // hostA creates a course + a cohort it instructs.
    const course = await api(h, 'POST', `/orgs/${org.orgId}/courses`, {
      token: hostA.accessToken,
      body: { slug: `host-course-${randomUUID().slice(0, 8)}`, title: 'Host Course' },
    });
    expect(course.status).toBe(201);
    const cohort = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/courses/${course.body['id'] as string}/cohorts`,
      {
        token: hostA.accessToken,
        body: {
          slug: `host-cohort-${randomUUID().slice(0, 8)}`,
          title: 'Host Cohort',
          capacity: 3,
        },
      },
    );
    expect(cohort.status).toBe(201);
    const cohortId = cohort.body['id'] as string;

    // hostA can read its own cohort.
    const ownRead = await api(h, 'GET', `/orgs/${org.orgId}/courses/cohorts/${cohortId}`, {
      token: hostA.accessToken,
    });
    expect(ownRead.status).toBe(200);

    // hostB (a different instructor) cannot see hostA's cohort → 404 (own-scope isolation).
    const foreignRead = await api(h, 'GET', `/orgs/${org.orgId}/courses/cohorts/${cohortId}`, {
      token: hostB.accessToken,
    });
    expect(foreignRead.status).toBe(404);

    // The owner (org-wide) CAN see it.
    const ownerRead = await api(h, 'GET', `/orgs/${org.orgId}/courses/cohorts/${cohortId}`, {
      token: org.owner.accessToken,
    });
    expect(ownerRead.status).toBe(200);
  });
});
