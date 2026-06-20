/**
 * Feature 023 — US (tenant isolation, FR-009/SC-005): org B cannot read, declare, start, or
 * verify against org A's minor profiles / guardian verifications. A foreign policy id or a
 * foreign verification id resolves to 404 (indistinguishable from nonexistent — the tenant
 * client scopes every read/write by the caller's org). Declaring an age in org B creates a
 * row scoped to org B, never touching org A's same-subjectKey profile.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createConsentPolicy } from './consent-helpers.js';
import {
  completeGuardianVerification,
  declareSubjectAge,
  startGuardianVerification,
} from './consent-minor-helpers.js';

// Real UUIDs — the DTO validates subjectGuestId with @IsUUID (it is a real guest id in prod).
const ISO_GUEST_ID = 'a1b2c3d4-0000-4000-8000-000000000001';
const ISO_SHARED_GUEST_ID = 'a1b2c3d4-0000-4000-8000-000000000002';

describe('consent minor tenant isolation (feature 023, FR-009)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let policyAId: string;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    const created = await createConsentPolicy(h, orgA, orgA.owner.accessToken, {
      key: `iso.${Date.now()}`,
      audienceRole: 'PARTICIPANT',
    });
    policyAId = created.body['id'] as string;
  });

  afterAll(async () => {
    await h.close();
  });

  it('org B cannot start a guardian ceremony against org A\'s policy (foreign id → 404)', async () => {
    const res = await startGuardianVerification(h, orgB, orgB.owner.accessToken, policyAId, {
      subjectType: 'GUEST',
      subjectGuestId: ISO_GUEST_ID,
      guardianActorType: 'SYSTEM',
    });
    expect(res.status).toBe(404);
  });

  it('org B cannot verify org A\'s guardian verification (foreign id → 404)', async () => {
    // org A starts a real ceremony.
    const started = await startGuardianVerification(h, orgA, orgA.owner.accessToken, policyAId, {
      subjectType: 'GUEST',
      subjectGuestId: ISO_GUEST_ID,
      guardianActorType: 'SYSTEM',
    });
    expect(started.status).toBe(201);
    const verificationId = started.body['id'] as string;

    // org B tries to verify org A's ceremony by id → 404 (tenant-isolated).
    const stolen = await completeGuardianVerification(
      h,
      orgB,
      orgB.owner.accessToken,
      verificationId,
      'VERIFIED',
    );
    expect(stolen.status).toBe(404);

    // org A can still verify its own.
    const own = await completeGuardianVerification(
      h,
      orgA,
      orgA.owner.accessToken,
      verificationId,
      'VERIFIED',
    );
    expect(own.status).toBe(200);
    expect(own.body['status']).toBe('VERIFIED');
  });

  it('declaring an age in org B is scoped to org B (never the same-subjectKey org A profile)', async () => {
    const subjectGuestId = ISO_SHARED_GUEST_ID;
    const inA = await declareSubjectAge(h, orgA, orgA.owner.accessToken, {
      subjectType: 'GUEST',
      subjectGuestId,
      ageBand: 'AGE_13_17',
    });
    expect(inA.status).toBe(200);
    expect(inA.body['isMinor']).toBe(true);

    const inB = await declareSubjectAge(h, orgB, orgB.owner.accessToken, {
      subjectType: 'GUEST',
      subjectGuestId,
      ageBand: 'ADULT',
    });
    expect(inB.status).toBe(200);
    expect(inB.body['isMinor']).toBe(false);

    // Two distinct rows (one per org), neither overwriting the other.
    const profiles = await h.prisma.subjectAgeProfile.findMany({
      where: { subjectKey: `guest:${subjectGuestId}` },
    });
    const orgIds = new Set(profiles.map((p) => p.organizationId));
    expect(orgIds.has(orgA.orgId)).toBe(true);
    expect(orgIds.has(orgB.orgId)).toBe(true);
    const aProfile = profiles.find((p) => p.organizationId === orgA.orgId);
    const bProfile = profiles.find((p) => p.organizationId === orgB.orgId);
    expect(aProfile?.isMinor).toBe(true);
    expect(bProfile?.isMinor).toBe(false);
  });
});
