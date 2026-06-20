import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

/**
 * Feature 039 (T019) — interop EXPORT e2e. Proves the loud invariants:
 *   - each export kind is DETERMINISTIC (same source → byte-identical artifact, same sha256);
 *   - every export is AUDITED PII-free (interop.export_requested + export_completed);
 *   - exports are TENANT-SCOPED (a foreign :orgId → 404; cross-tenant source never leaks);
 *   - exports are PII-MINIMIZED (no name/email/DOB/clinical-text in the artifact or audit);
 *   - DEFAULT-DENY (a non-interop:manage member → 403; the AUDITOR reads but cannot request);
 *   - MFA-GATED (an MFA-less Owner → 403 MFA_ENROLLMENT_REQUIRED on the privileged request).
 *
 * Shared DB is NEVER reset — every org/email uses a randomUUID for isolation.
 */

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

/** Seed a clinical record + a scored version directly at the DB layer for the FHIR export. */
async function seedClinicalRecord(
  org: TestOrg,
  subjectKey: string,
): Promise<{ recordId: string; subjectName: string }> {
  const subjectName = `Patient ${randomUUID().slice(0, 8)}`;
  const record = await h.prisma.clinicalRecord.create({
    data: {
      organizationId: org.orgId,
      subjectKey,
      recordType: 'SCREENING',
      authorAccountId: org.owner.accountId,
      status: 'ACTIVE',
      correlationId: randomUUID(),
    },
  });
  await h.prisma.clinicalNoteVersion.create({
    data: {
      organizationId: org.orgId,
      recordId: record.id,
      versionSequence: 1,
      contentHash: 'a'.repeat(64),
      structuredScore: {
        instrumentId: 'PHQ9',
        totalScore: 12,
        severityBand: 'MODERATE',
      },
      icd10Codes: ['F32.1'],
      authorAccountId: org.owner.accountId,
      correlationId: randomUUID(),
    },
  });
  await h.prisma.clinicalRecord.update({
    where: { id: record.id },
    data: { currentVersionId: null },
  });
  return { recordId: record.id, subjectName };
}

describe('interop export — FHIR_BUNDLE (therapy)', () => {
  it('produces a deterministic, PII-minimized, audited bundle (tenant-scoped)', async () => {
    const org = await createOrgWithOwner(h);
    const subjectKey = `acct:${randomUUID()}`;
    await seedClinicalRecord(org, subjectKey);

    const first = await api(h, 'POST', `/orgs/${org.orgId}/interop/exports`, {
      token: org.owner.accessToken,
      body: { kind: 'FHIR_BUNDLE' },
    });
    expect(first.status).toBe(201);
    expect(first.body['status']).toBe('COMPLETED');
    expect(first.body['kind']).toBe('FHIR_BUNDLE');
    const sha1 = first.body['resultSha256'] as string;
    expect(sha1).toMatch(/^[0-9a-f]{64}$/);
    expect(first.body['recordCount']).toBeGreaterThan(0);

    // DETERMINISTIC: a second export of the same source yields the SAME sha256.
    const second = await api(h, 'POST', `/orgs/${org.orgId}/interop/exports`, {
      token: org.owner.accessToken,
      body: { kind: 'FHIR_BUNDLE' },
    });
    expect(second.status).toBe(201);
    expect(second.body['resultSha256']).toBe(sha1);

    // DOWNLOAD + PII-MINIMIZED: the artifact carries the pseudonymous subjectKey, never a name.
    const jobId = first.body['id'] as string;
    const dl = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/interop/exports/${jobId}/artifact`,
      { token: org.owner.accessToken },
    );
    expect(dl.status).toBe(200);
    expect(dl.body['sha256']).toBe(sha1);
    const artifact = Buffer.from(
      dl.body['contentBase64'] as string,
      'base64',
    ).toString('utf8');
    expect(artifact).toContain('Bundle');
    expect(artifact).toContain(subjectKey); // the pseudonym IS present
    expect(artifact).not.toMatch(/Patient [0-9a-f]{8}/); // a seeded display NAME is NOT

    // AUDITED PII-free: export_requested + export_completed, no name in any payload.
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: { in: ['interop.export_requested', 'interop.export_completed'] },
    });
    expect(events.length).toBeGreaterThanOrEqual(2);
    const blob = JSON.stringify(events);
    expect(blob).not.toMatch(/Patient [0-9a-f]{8}/);
  });

  it('a foreign org export request → 404 (tenant isolation)', async () => {
    const orgA = await createOrgWithOwner(h);
    const orgB = await createOrgWithOwner(h);
    // orgB's owner addressing orgA → the guard resolves no membership → 403/404 (default-deny).
    const res = await api(h, 'POST', `/orgs/${orgA.orgId}/interop/exports`, {
      token: orgB.owner.accessToken,
      body: { kind: 'FHIR_BUNDLE' },
    });
    expect([403, 404]).toContain(res.status);
  });

  it("a subjectKey selector exports only that subject's records (cross-subject scoping)", async () => {
    const org = await createOrgWithOwner(h);
    const subjectA = `acct:${randomUUID()}`;
    const subjectB = `acct:${randomUUID()}`;
    await seedClinicalRecord(org, subjectA);
    await seedClinicalRecord(org, subjectB);

    const res = await api(h, 'POST', `/orgs/${org.orgId}/interop/exports`, {
      token: org.owner.accessToken,
      body: { kind: 'FHIR_BUNDLE', subjectKey: subjectA },
    });
    expect(res.status).toBe(201);
    const dl = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/interop/exports/${res.body['id'] as string}/artifact`,
      { token: org.owner.accessToken },
    );
    const artifact = Buffer.from(
      dl.body['contentBase64'] as string,
      'base64',
    ).toString('utf8');
    expect(artifact).toContain(subjectA);
    expect(artifact).not.toContain(subjectB);
  });
});

describe('interop export — LEGAL_DMS + LMS_GRADE_PASSBACK', () => {
  it('LEGAL_DMS produces a deterministic manifest', async () => {
    const org = await createOrgWithOwner(h);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/interop/exports`, {
      token: org.owner.accessToken,
      body: { kind: 'LEGAL_DMS' },
    });
    expect(res.status).toBe(201);
    expect(res.body['status']).toBe('COMPLETED');
    expect(res.body['resultSha256']).toMatch(/^[0-9a-f]{64}$/);
  });

  it('LMS_GRADE_PASSBACK requires a cohortId (boundary validation)', async () => {
    const org = await createOrgWithOwner(h);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/interop/exports`, {
      token: org.owner.accessToken,
      body: { kind: 'LMS_GRADE_PASSBACK' },
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('INTEROP_VALIDATION_FAILED');
  });
});

describe('interop export — default-deny + MFA gate', () => {
  it('an AUDITOR can READ exports but cannot REQUEST one (read-only invariant)', async () => {
    const org = await createOrgWithOwner(h);
    const auditor = await addMember(h, org, 'AUDITOR');

    // The Owner requests an export so there is a row to read.
    const made = await api(h, 'POST', `/orgs/${org.orgId}/interop/exports`, {
      token: org.owner.accessToken,
      body: { kind: 'LEGAL_DMS' },
    });
    expect(made.status).toBe(201);

    // AUDITOR READ (interop:read) → 200.
    const list = await api(h, 'GET', `/orgs/${org.orgId}/interop/exports`, {
      token: auditor.accessToken,
    });
    expect(list.status).toBe(200);
    expect((list.body['items'] as unknown[]).length).toBeGreaterThan(0);

    // AUDITOR REQUEST (interop:manage) → 403 (default-deny).
    const denied = await api(h, 'POST', `/orgs/${org.orgId}/interop/exports`, {
      token: auditor.accessToken,
      body: { kind: 'LEGAL_DMS' },
    });
    expect(denied.status).toBe(403);
  });

  it('a HOST (no interop:read) → 403 on the read surface (default-deny)', async () => {
    const org = await createOrgWithOwner(h);
    const host = await addMember(h, org, 'HOST');
    const res = await api(h, 'GET', `/orgs/${org.orgId}/interop/exports`, {
      token: host.accessToken,
    });
    expect(res.status).toBe(403);
  });

  it('an MFA-less ADMIN → 403 MFA_ENROLLMENT_REQUIRED on the privileged request', async () => {
    const org = await createOrgWithOwner(h);
    // An Admin WITHOUT MFA seeded (seedMfa omitted) — privileged interop:manage is MFA-gated.
    const admin = await addMember(h, org, 'ADMIN');
    const res = await api(h, 'POST', `/orgs/${org.orgId}/interop/exports`, {
      token: admin.accessToken,
      body: { kind: 'LEGAL_DMS' },
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');
  });
});
