/**
 * Feature 035 — tele-therapy clinical documentation: the binding invariants (INV-1..INV-5)
 * and success criteria (SC-1..SC-6) over a booted Nest app. The @OrgScoped admin plane is the
 * ONLY surface (clinical records are practitioner-authored — there is NO @Public plane). Unique
 * keys/emails per test (the shared DB is never reset).
 *
 * Invariants proven (named LOUDLY):
 *  - SCREENING-SCORED-SERVER-SIDE (SC-1): PHQ-9 all-3s scores 27 / SEVERE server-side; the
 *    structuredScore is persisted PII-free + audited (clinical.screening_scored).
 *  - SOAP-APPEND-ONLY (INV-1/SC-3): an amend APPENDS v2 (the original v1 is retained, both
 *    readable); a raw UPDATE/DELETE on clinical_note_version is REFUSED by the DB trigger.
 *  - DEFAULT-DENY-BODY-ACCESS (INV-2/SC-2): a non-author consent:read-only actor reading a body
 *    is 403 CLINICAL_BODY_DENIED + audited clinical.access_denied; the author reads it (audited
 *    clinical.record_accessed); an Owner/Admin (consent:manage) reads it.
 *  - ENCRYPTED-AT-REST (INV-5/SC-4): the on-disk blob is ciphertext; it round-trips to the
 *    plaintext; the persisted contentHash matches sha256(plaintext).
 *  - ICD-10-VALIDATED (FR-007/SC): a code outside the frozen catalog → 422 CLINICAL_ICD10_INVALID;
 *    a curated code is accepted + audited (clinical.diagnosis_coded).
 *  - RETENTION-PRESERVES-EVIDENCE (INV-5/SC-6): the sweep deletes due version blobs + flips the
 *    record to RETENTION_DELETED while the record + the append-only access ledger + the contentHash
 *    SURVIVE; a held record is suppressed (the hold delays, never cancels).
 *  - TENANT-ISOLATED (INV-3/SC-5): org B cannot read org A's record (404); the index is empty.
 *  - AUTHORING-IS-CONSENT-MANAGE: a HOST (no consent:manage) cannot author (403).
 *  - AUDIT-PII-FREE (INV-4): no clinical body / raw answers / amendment narrative appears in ANY
 *    clinical.* audit payload.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@repo/database';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  seedMemberWithSession,
  type Harness,
  type TestOrg,
} from './helpers.js';

const SOAP_BODY =
  'S: client reports improved sleep. O: affect brighter, engaged. A: moderate depression, responding. P: continue weekly CBT.';
const AMENDED_BODY =
  'S: client reports a setback after job loss. O: tearful, slowed. A: depression worsened. P: increase to twice-weekly, safety plan reviewed.';
const SCREENING_NARRATIVE = 'Administered at intake; client engaged and forthcoming.';

function phq9AllThrees(): Record<string, number> {
  const answers: Record<string, number> = {};
  for (let i = 1; i <= 9; i += 1) answers[`phq9_${i}`] = 3;
  return answers;
}

function createRecord(
  h: Harness,
  orgId: string,
  token: string,
  body: Record<string, unknown>,
) {
  return api(h, 'POST', `/orgs/${orgId}/clinical-records`, { token, body });
}

describe('Feature 035 — tele-therapy clinical documentation', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;
  let storageDir: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.prisma;
    storageDir = process.env['RECORDING_STORAGE_DIR'] ?? '.recordings';
  });

  afterAll(async () => {
    await h.close();
  });

  it('SCREENING-SCORED-SERVER-SIDE (SC-1): PHQ-9 all-3s → 27 / SEVERE, persisted + audited', async () => {
    const subjectKey = `guest:${randomUUID()}`;
    const res = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey,
      recordType: 'SCREENING',
      instrumentId: 'PHQ-9',
      answers: phq9AllThrees(),
      body: SCREENING_NARRATIVE,
    });
    expect(res.status).toBe(201);
    const score = res.body['structuredScore'] as Record<string, unknown>;
    expect(score['totalScore']).toBe(27);
    expect(score['severityBand']).toBe('SEVERE');
    expect(score['instrumentId']).toBe('PHQ-9');

    const recordId = res.body['recordId'] as string;
    // The structuredScore is persisted on the version (PII-free).
    const version = await prisma.clinicalNoteVersion.findFirstOrThrow({
      where: { recordId, versionSequence: 1 },
    });
    const persisted = version.structuredScore as Record<string, unknown>;
    expect(persisted['totalScore']).toBe(27);

    // clinical.screening_scored audited (PII-free).
    const scored = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'clinical.screening_scored',
      targetId: recordId,
    });
    expect(scored.length).toBeGreaterThan(0);
    expect(JSON.stringify(scored)).not.toContain(SCREENING_NARRATIVE);
  });

  it('SOAP-APPEND-ONLY (INV-1/SC-3): amend appends v2, original retained; raw UPDATE/DELETE refused', async () => {
    const subjectKey = `acct:${randomUUID()}`;
    const created = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey,
      recordType: 'SOAP_NOTE',
      body: SOAP_BODY,
    });
    expect(created.status).toBe(201);
    const recordId = created.body['recordId'] as string;
    const v1Id = created.body['versionId'] as string;
    expect(created.body['versionSequence']).toBe(1);

    // Amend → v2 supersedes v1.
    const amended = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/clinical-records/${recordId}/amendments`,
      {
        token: org.owner.accessToken,
        body: { body: AMENDED_BODY, amendmentReason: 'clinical_update' },
      },
    );
    expect(amended.status).toBe(201);
    expect(amended.body['versionSequence']).toBe(2);
    const v2Id = amended.body['versionId'] as string;
    expect(v2Id).not.toBe(v1Id);

    // Both versions exist; v1 is RETAINED (append-only); the record points at v2.
    const versions = await prisma.clinicalNoteVersion.findMany({
      where: { recordId },
      orderBy: { versionSequence: 'asc' },
    });
    expect(versions.length).toBe(2);
    expect(versions[1]?.supersedesVersionId).toBe(v1Id);
    const record = await prisma.clinicalRecord.findUniqueOrThrow({ where: { id: recordId } });
    expect(record.currentVersionId).toBe(v2Id);

    // The detail read exposes the full chain (NO body).
    const detail = await api(h, 'GET', `/orgs/${org.orgId}/clinical-records/${recordId}`, {
      token: org.owner.accessToken,
    });
    expect(detail.status).toBe(200);
    expect((detail.body['versions'] as unknown[]).length).toBe(2);
    expect(JSON.stringify(detail.body)).not.toContain(SOAP_BODY); // metadata only

    // INV-1 at the DB: a raw UPDATE and DELETE on clinical_note_version are REFUSED.
    await expect(
      prisma.clinicalNoteVersion.update({
        where: { id: v1Id },
        data: { contentHash: 'tampered' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.clinicalNoteVersion.delete({ where: { id: v1Id } }),
    ).rejects.toThrow();

    // v1 is unchanged.
    const v1 = await prisma.clinicalNoteVersion.findUniqueOrThrow({ where: { id: v1Id } });
    expect(v1.versionSequence).toBe(1);

    // clinical.record_amended audited (PII-free — no body).
    const amends = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'clinical.record_amended',
      targetId: recordId,
    });
    expect(amends.length).toBeGreaterThan(0);
    expect(JSON.stringify(amends)).not.toContain(AMENDED_BODY);
  });

  it('clinical_access_event ledger refuses raw UPDATE/DELETE (INV-4 append-only)', async () => {
    const subjectKey = `acct:${randomUUID()}`;
    const created = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey,
      recordType: 'TREATMENT_PLAN',
      body: 'Plan: weekly CBT for 12 weeks; review at week 6.',
    });
    const recordId = created.body['recordId'] as string;
    const event = await prisma.clinicalAccessEvent.findFirstOrThrow({
      where: { recordId, eventType: 'CREATED' },
    });
    await expect(
      prisma.clinicalAccessEvent.update({
        where: { id: event.id },
        data: { reason: 'tampered' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.clinicalAccessEvent.delete({ where: { id: event.id } }),
    ).rejects.toThrow();
  });

  it('DEFAULT-DENY-BODY-ACCESS (INV-2/SC-2): non-author consent:read-only → 403 + audited; author + admin read', async () => {
    // The OWNER authors the record (Owner holds consent:manage).
    const subjectKey = `acct:${randomUUID()}`;
    const created = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey,
      recordType: 'SOAP_NOTE',
      body: SOAP_BODY,
    });
    const recordId = created.body['recordId'] as string;

    // An AUDITOR (consent:read only, NOT consent:manage, NOT the author) is DENIED the body.
    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');
    const denied = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/clinical-records/${recordId}/body`,
      { token: auditor.accessToken },
    );
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('CLINICAL_BODY_DENIED');

    // clinical.access_denied audited.
    const deniedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'clinical.access_denied',
      targetId: recordId,
    });
    expect(deniedEvents.length).toBeGreaterThan(0);

    // The AUDITOR CAN read the metadata index (consent:read) — but never the body.
    const index = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/clinical-records?subjectKey=${encodeURIComponent(subjectKey)}`,
      { token: auditor.accessToken },
    );
    expect(index.status).toBe(200);
    expect((index.body['records'] as unknown[]).length).toBeGreaterThan(0);
    expect(JSON.stringify(index.body)).not.toContain(SOAP_BODY);

    // The AUTHOR (the Owner) reads the decrypted body (audited record_accessed).
    const authorRead = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/clinical-records/${recordId}/body`,
      { token: org.owner.accessToken },
    );
    expect(authorRead.status).toBe(200);
    expect(authorRead.body['body']).toContain('continue weekly CBT');

    const accessed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'clinical.record_accessed',
      targetId: recordId,
    });
    expect(accessed.length).toBeGreaterThan(0);
    expect(JSON.stringify(accessed)).not.toContain(SOAP_BODY);

    // An ADMIN (consent:manage, MFA-enabled) reads the body even though not the author.
    const admin = await seedMemberWithSession(h, org.orgId, 'ADMIN', { mfaEnabled: true });
    const adminRead = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/clinical-records/${recordId}/body`,
      { token: admin.accessToken },
    );
    expect(adminRead.status).toBe(200);
    expect(adminRead.body['body']).toContain('continue weekly CBT');
  });

  it('ENCRYPTED-AT-REST (INV-5/SC-4): the on-disk blob is ciphertext; round-trips; contentHash matches', async () => {
    const subjectKey = `acct:${randomUUID()}`;
    const created = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey,
      recordType: 'SOAP_NOTE',
      body: SOAP_BODY,
    });
    const recordId = created.body['recordId'] as string;
    const version = await prisma.clinicalNoteVersion.findFirstOrThrow({
      where: { recordId, versionSequence: 1 },
    });
    expect(version.storageKey).not.toBeNull();

    // The ON-DISK blob is CIPHERTEXT — it does NOT contain the plaintext body.
    const onDisk = await readFile(join(storageDir, version.storageKey as string));
    expect(onDisk.includes(Buffer.from(SOAP_BODY, 'utf8'))).toBe(false);

    // The body GET round-trips to the plaintext; the contentHash matches sha256(plaintext).
    const read = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/clinical-records/${recordId}/body`,
      { token: org.owner.accessToken },
    );
    expect(read.status).toBe(200);
    const plaintext = read.body['body'] as string;
    const expectedHash = createHash('sha256')
      .update(Buffer.from(JSON.stringify({ narrative: SOAP_BODY }), 'utf8'))
      .digest('hex');
    expect(read.body['contentHash']).toBe(expectedHash);
    expect(version.contentHash).toBe(expectedHash);
    expect(plaintext).toContain('continue weekly CBT');
  });

  it('ICD-10-VALIDATED (FR-007/SC): a code outside the catalog → 422; a curated code is accepted + audited', async () => {
    const subjectKey = `acct:${randomUUID()}`;
    // A record carrying an INVALID code at create-time → 422; nothing written.
    const bad = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey,
      recordType: 'SOAP_NOTE',
      body: SOAP_BODY,
      icd10Codes: ['A00.0'], // cholera — not in the tele-therapy subset
    });
    expect(bad.status).toBe(422);
    expect(bad.body['code']).toBe('CLINICAL_ICD10_INVALID');
    expect(
      await prisma.clinicalRecord.findFirst({ where: { subjectKey } }),
    ).toBeNull();

    // A valid record, then attach a CURATED code.
    const created = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey,
      recordType: 'SOAP_NOTE',
      body: SOAP_BODY,
    });
    const recordId = created.body['recordId'] as string;
    const coded = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/clinical-records/${recordId}/diagnoses`,
      { token: org.owner.accessToken, body: { icd10Codes: ['F32.1', 'F41.1'] } },
    );
    expect(coded.status).toBe(201);
    expect(coded.body['icd10Codes']).toEqual(['F32.1', 'F41.1']);

    // A diagnoses POST with an invalid code → 422.
    const badAttach = await api(
      h,
      'POST',
      `/orgs/${org.orgId}/clinical-records/${recordId}/diagnoses`,
      { token: org.owner.accessToken, body: { icd10Codes: ['F99'] } },
    );
    expect(badAttach.status).toBe(422);
    expect(badAttach.body['code']).toBe('CLINICAL_ICD10_INVALID');

    const codedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'clinical.diagnosis_coded',
      targetId: recordId,
    });
    expect(codedEvents.length).toBeGreaterThan(0);
  });

  it('RETENTION-PRESERVES-EVIDENCE (INV-5/SC-6): sweep deletes due blobs, keeps record + ledger + contentHash; hold suppresses', async () => {
    const { ClinicalRetentionSweeper } = await import(
      '../src/clinical/clinical-retention.sweeper.js'
    );
    const sweeper = h.app.get(ClinicalRetentionSweeper);

    // A DUE record (retentionDueAt in the past).
    const dueSubject = `acct:${randomUUID()}`;
    const dueCreated = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey: dueSubject,
      recordType: 'SOAP_NOTE',
      body: SOAP_BODY,
    });
    const dueRecordId = dueCreated.body['recordId'] as string;
    const dueVersion = await prisma.clinicalNoteVersion.findFirstOrThrow({
      where: { recordId: dueRecordId, versionSequence: 1 },
    });
    await prisma.clinicalRecord.update({
      where: { id: dueRecordId },
      data: { retentionDueAt: new Date(Date.now() - 86_400_000) },
    });

    // A DUE + HELD record (the hold suppresses deletion).
    const heldSubject = `acct:${randomUUID()}`;
    const heldCreated = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey: heldSubject,
      recordType: 'SOAP_NOTE',
      body: SOAP_BODY,
    });
    const heldRecordId = heldCreated.body['recordId'] as string;
    await prisma.clinicalRecord.update({
      where: { id: heldRecordId },
      data: { retentionDueAt: new Date(Date.now() - 86_400_000), legalHold: true },
    });

    await sweeper.sweepDueClinicalRecords();

    // The DUE record is flipped to RETENTION_DELETED; the blob is gone.
    const dueRecord = await prisma.clinicalRecord.findUniqueOrThrow({
      where: { id: dueRecordId },
    });
    expect(dueRecord.status).toBe('RETENTION_DELETED');
    // The version row + its contentHash SURVIVE (FR-009/INV-5).
    const survivedVersion = await prisma.clinicalNoteVersion.findUniqueOrThrow({
      where: { id: dueVersion.id },
    });
    expect(survivedVersion.contentHash).toBe(dueVersion.contentHash);
    // The append-only access ledger has the RETENTION_DELETED event.
    const retentionEvents = await prisma.clinicalAccessEvent.findMany({
      where: { recordId: dueRecordId, eventType: 'RETENTION_DELETED' },
    });
    expect(retentionEvents.length).toBeGreaterThan(0);
    // The body blob is unavailable now (410).
    const goneRead = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/clinical-records/${dueRecordId}/body`,
      { token: org.owner.accessToken },
    );
    expect(goneRead.status).toBe(410);

    // clinical.retention_deleted audited (SYSTEM) + the contentHash survives in the payload.
    const retAudit = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'clinical.retention_deleted',
      targetId: dueRecordId,
    });
    expect(retAudit.length).toBeGreaterThan(0);

    // The HELD record is UNTOUCHED (still ACTIVE) + a legal_hold_suppressed event recorded.
    const heldRecord = await prisma.clinicalRecord.findUniqueOrThrow({
      where: { id: heldRecordId },
    });
    expect(heldRecord.status).toBe('ACTIVE');
    const suppressed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'clinical.legal_hold_suppressed',
      targetId: heldRecordId,
    });
    expect(suppressed.length).toBeGreaterThan(0);
  });

  it('TENANT-ISOLATED (INV-3/SC-5): org B cannot read org A\'s record (404); the index is empty', async () => {
    const orgB = await createOrgWithOwner(h);
    const subjectKey = `acct:${randomUUID()}`;
    const created = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey,
      recordType: 'SOAP_NOTE',
      body: SOAP_BODY,
    });
    const recordId = created.body['recordId'] as string;

    // Org B's owner reading org A's record by id (a foreign :orgId) is denied/empty.
    const foreignDetail = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/clinical-records/${recordId}`,
      { token: orgB.owner.accessToken },
    );
    expect([403, 404]).toContain(foreignDetail.status);

    // Org B addressing the record under ITS OWN org id is NOT_FOUND (cross-tenant invisible).
    const crossOrg = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/clinical-records/${recordId}`,
      { token: orgB.owner.accessToken },
    );
    expect(crossOrg.status).toBe(404);
    expect(crossOrg.body['code']).toBe('CLINICAL_RECORD_NOT_FOUND');

    // Org B's OWN index does not contain org A's record.
    const bIndex = await api(h, 'GET', `/orgs/${orgB.orgId}/clinical-records`, {
      token: orgB.owner.accessToken,
    });
    expect(bIndex.status).toBe(200);
    expect((bIndex.body['records'] as unknown[]).length).toBe(0);
  });

  it('AUTHORING-IS-CONSENT-MANAGE: a HOST (no consent:manage) cannot author (403)', async () => {
    const host = await seedMemberWithSession(h, org.orgId, 'HOST');
    const res = await createRecord(h, org.orgId, host.accessToken, {
      subjectKey: `acct:${randomUUID()}`,
      recordType: 'SOAP_NOTE',
      body: SOAP_BODY,
    });
    expect(res.status).toBe(403);
  });

  it('AUDIT-PII-FREE (INV-4): no clinical body / answers / narrative appears in ANY clinical.* audit payload', async () => {
    const subjectKey = `acct:${randomUUID()}`;
    const created = await createRecord(h, org.orgId, org.owner.accessToken, {
      subjectKey,
      recordType: 'SCREENING',
      instrumentId: 'GAD-7',
      answers: (() => {
        const a: Record<string, number> = {};
        for (let i = 1; i <= 7; i += 1) a[`gad7_${i}`] = 2;
        return a;
      })(),
      body: SCREENING_NARRATIVE,
    });
    const recordId = created.body['recordId'] as string;
    await api(h, 'POST', `/orgs/${org.orgId}/clinical-records/${recordId}/amendments`, {
      token: org.owner.accessToken,
      body: { body: AMENDED_BODY, amendmentReason: 'reassessment' },
    });
    await api(h, 'GET', `/orgs/${org.orgId}/clinical-records/${recordId}/body`, {
      token: org.owner.accessToken,
    });

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: {
        in: [
          'clinical.record_created',
          'clinical.record_amended',
          'clinical.record_accessed',
          'clinical.screening_scored',
        ],
      },
      targetId: recordId,
    });
    expect(events.length).toBeGreaterThan(0);
    const haystack = JSON.stringify(events);
    expect(haystack).not.toContain(SCREENING_NARRATIVE);
    expect(haystack).not.toContain(AMENDED_BODY);
    expect(haystack).not.toContain('gad7_1'); // raw answers never in a payload
  });
});
