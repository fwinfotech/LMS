/**
 * Feature 036 — tele-law matter / case management: acceptance + the loud invariants.
 *
 * INVARIANTS PROVEN (named loudly):
 *  - INV-EXHIBIT-SEQUENTIAL-NO-GAPS: N exhibit introductions yield numbers 1..N with no gaps,
 *    no duplicates (SC-001) — including under CONCURRENCY.
 *  - INV-CERTIFICATION-APPEND-ONLY-IMMUTABLE: a RecordingCertification refuses direct UPDATE +
 *    DELETE at the DB level, snapshots the recording's contentHash, and re-certify → 409 (SC-002/
 *    SC-003/FR-006).
 *  - INV-EXHIBIT-APPEND-ONLY: an Exhibit refuses direct UPDATE + DELETE at the DB level (SC-002).
 *  - INV-MATTER-TENANT-ISOLATED: a foreign-org matter / link / exhibit / certification is
 *    unreachable (404, SC-004).
 *  - INV-CERTIFY-GATE: an un-finalized recording cannot be certified (409, SC-003).
 *  - INV-LEGAL-HOLD-BULK-AUDITED: a bulk-place holds every linked scope and is fully audited (SC-005).
 *  - INV-REFERENCE-GAP-FREE: matter reference numbers are gap-free per org/year.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  addLink,
  bulkLegalHold,
  certifyRecording,
  closeMatter,
  createMatter,
  getMatter,
  introduceExhibit,
  listCertifications,
  listExhibits,
  listLinks,
  removeLink,
  seedFile,
  seedFinalizedRecording,
  seedSession,
} from './matters-helpers.js';

describe('feature 036 — matter / case management', () => {
  let h: Harness;
  let org: TestOrg;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    token = org.owner.accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  // --- US1: aggregate a case --------------------------------------------------

  it('creates a matter with a gap-free server reference + caseNumber, idempotent on caseNumber', async () => {
    const caseNumber = `CASE-${randomUUID().slice(0, 12)}`;
    const first = await createMatter(h, org.orgId, token, { caseNumber, title: 'Acme v. Beta' });
    expect(first.status).toBe(201);
    expect(first.body['caseNumber']).toBe(caseNumber);
    expect(typeof first.body['referenceNumber']).toBe('string');
    expect(first.body['referenceNumber'] as string).toMatch(/^MAT\/\d{4}\/\d{6}$/);
    expect(first.body['status']).toBe('OPEN');

    // Idempotent: a re-create with the same caseNumber returns the SAME matter.
    const again = await createMatter(h, org.orgId, token, { caseNumber, title: 'whatever' });
    expect(again.status).toBe(201);
    expect(again.body['id']).toBe(first.body['id']);
    expect(again.body['referenceNumber']).toBe(first.body['referenceNumber']);
  });

  it('INV-REFERENCE-GAP-FREE: sequential matter references are gap-free per org/year', async () => {
    const isolated = await createOrgWithOwner(h);
    const refs: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await createMatter(h, isolated.orgId, isolated.owner.accessToken);
      const ref = res.body['referenceNumber'] as string;
      refs.push(Number(ref.split('/')[2]));
    }
    expect(refs).toEqual([1, 2, 3, 4, 5]);
  });

  it('links meetings/recordings/files/sessions to a matter; the link list shows the evidentiary set; re-link is idempotent', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const recording = await seedFinalizedRecording(h, org, session);
    const file = await seedFile(h, org, session.meetingId);

    const meetingLink = await addLink(h, org.orgId, token, matterId, {
      linkType: 'MEETING',
      targetId: session.meetingId,
    });
    expect(meetingLink.status).toBe(201);
    await addLink(h, org.orgId, token, matterId, { linkType: 'RECORDING', targetId: recording.id });
    await addLink(h, org.orgId, token, matterId, { linkType: 'FILE', targetId: file.id });
    await addLink(h, org.orgId, token, matterId, {
      linkType: 'MEDIA_SESSION',
      targetId: session.mediaSessionId,
    });

    // Idempotent re-link returns the existing link id.
    const reLink = await addLink(h, org.orgId, token, matterId, {
      linkType: 'MEETING',
      targetId: session.meetingId,
    });
    expect(reLink.body['id']).toBe(meetingLink.body['id']);

    const links = await listLinks(h, org.orgId, token, matterId);
    expect((links.body['items'] as unknown[]).length).toBe(4);
  });

  it('refuses a cross-org link target with 404 (tenant isolation)', async () => {
    const other = await createOrgWithOwner(h);
    const otherSession = await seedSession(h, other);
    const matter = (await createMatter(h, org.orgId, token)).body;
    const res = await addLink(h, org.orgId, token, matter['id'] as string, {
      linkType: 'MEETING',
      targetId: otherSession.meetingId,
    });
    expect(res.status).toBe(404);
  });

  it('removes a link (audited)', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const link = await addLink(h, org.orgId, token, matterId, {
      linkType: 'MEETING',
      targetId: session.meetingId,
    });
    const res = await removeLink(h, org.orgId, token, matterId, link.body['id'] as string);
    expect(res.status).toBe(204);
    const links = await listLinks(h, org.orgId, token, matterId);
    expect((links.body['items'] as unknown[]).length).toBe(0);

    const removed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'matter.link_removed',
      targetId: matterId,
    });
    expect(removed.length).toBeGreaterThan(0);
  });

  // --- US2: exhibit lifecycle -------------------------------------------------

  it('INV-EXHIBIT-SEQUENTIAL-NO-GAPS: serial introductions yield 1..N, with the source hash snapshot', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const numbers: number[] = [];
    let lastHash = '';
    for (let i = 0; i < 6; i += 1) {
      const recording = await seedFinalizedRecording(h, org, session);
      const res = await introduceExhibit(h, org.orgId, token, matterId, {
        sourceType: 'RECORDING',
        sourceId: recording.id,
      });
      expect(res.status).toBe(201);
      numbers.push(res.body['exhibitNumber'] as number);
      lastHash = res.body['sourceContentHash'] as string;
      expect(lastHash).toBe(recording.contentHash);
      expect(res.body['exhibitMark']).toBe(
        `EX-${String(res.body['exhibitNumber']).padStart(3, '0')}`,
      );
    }
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('INV-EXHIBIT-SEQUENTIAL-NO-GAPS (concurrent): parallel introductions still yield a contiguous 1..N with no gap/dup', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const recordings = await Promise.all(
      Array.from({ length: 8 }, () => seedFinalizedRecording(h, org, session)),
    );
    const results = await Promise.all(
      recordings.map((r) =>
        introduceExhibit(h, org.orgId, token, matterId, {
          sourceType: 'RECORDING',
          sourceId: r.id,
        }),
      ),
    );
    for (const res of results) expect(res.status).toBe(201);
    const numbers = results.map((res) => res.body['exhibitNumber'] as number).sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]); // contiguous, unique
    expect(new Set(numbers).size).toBe(8); // no duplicates
  });

  it('introduces a FILE exhibit snapshotting the file version contentHash', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const hash = randomUUID().replace(/-/g, '') + 'b'.repeat(32);
    const file = await seedFile(h, org, undefined, { withVersionHash: hash });
    const res = await introduceExhibit(h, org.orgId, token, matterId, {
      sourceType: 'FILE',
      sourceId: file.id,
    });
    expect(res.status).toBe(201);
    expect(res.body['sourceContentHash']).toBe(hash);
  });

  it('INV-EXHIBIT-APPEND-ONLY: a direct UPDATE or DELETE of an exhibit is DB-refused', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const recording = await seedFinalizedRecording(h, org, session);
    const res = await introduceExhibit(h, org.orgId, token, matterId, {
      sourceType: 'RECORDING',
      sourceId: recording.id,
    });
    const exhibitId = res.body['id'] as string;
    await expect(
      h.prisma.exhibit.update({ where: { id: exhibitId }, data: { title: 'tampered' } }),
    ).rejects.toThrow();
    await expect(h.prisma.exhibit.delete({ where: { id: exhibitId } })).rejects.toThrow();
  });

  // --- US3: §65B certification ------------------------------------------------

  it('certifies a FINALIZED recording: the certification hash equals the recording contentHash (SC-003)', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const recording = await seedFinalizedRecording(h, org, session);
    const res = await certifyRecording(h, org.orgId, token, matterId, {
      recordingId: recording.id,
      statementRef: 'sec65b.standard',
    });
    expect(res.status).toBe(201);
    expect(res.body['contentHash']).toBe(recording.contentHash);
    expect(res.body['recordingId']).toBe(recording.id);

    const certs = await listCertifications(h, org.orgId, token, matterId);
    expect((certs.body['items'] as unknown[]).length).toBe(1);
  });

  it('INV-CERTIFY-GATE: an un-finalized recording cannot be certified (409)', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const active = await seedFinalizedRecording(h, org, session, { status: 'ACTIVE' });
    const res = await certifyRecording(h, org.orgId, token, matterId, { recordingId: active.id });
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('RECORDING_NOT_CERTIFIABLE');
  });

  it('INV-CERTIFY-GATE: a mismatched-integrity recording cannot be certified (409)', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const bad = await seedFinalizedRecording(h, org, session, { integrityMismatch: true });
    const res = await certifyRecording(h, org.orgId, token, matterId, { recordingId: bad.id });
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('RECORDING_NOT_CERTIFIABLE');
  });

  it('re-certifying a recording is refused 409 (one standing certification, FR-006)', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const recording = await seedFinalizedRecording(h, org, session);
    const first = await certifyRecording(h, org.orgId, token, matterId, {
      recordingId: recording.id,
    });
    expect(first.status).toBe(201);
    const again = await certifyRecording(h, org.orgId, token, matterId, {
      recordingId: recording.id,
    });
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('RECORDING_ALREADY_CERTIFIED');
  });

  it('INV-CERTIFICATION-APPEND-ONLY-IMMUTABLE: a direct UPDATE or DELETE of a certification is DB-refused', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const recording = await seedFinalizedRecording(h, org, session);
    const res = await certifyRecording(h, org.orgId, token, matterId, {
      recordingId: recording.id,
    });
    const certId = res.body['id'] as string;
    await expect(
      h.prisma.recordingCertification.update({
        where: { id: certId },
        data: { contentHash: 'tampered' },
      }),
    ).rejects.toThrow();
    await expect(
      h.prisma.recordingCertification.delete({ where: { id: certId } }),
    ).rejects.toThrow();
  });

  // --- US4: bulk legal-hold ---------------------------------------------------

  it('INV-LEGAL-HOLD-BULK-AUDITED: a bulk-place holds every linked scope and is fully audited (SC-005)', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    const recording = await seedFinalizedRecording(h, org, session);
    const file = await seedFile(h, org, session.meetingId);

    await addLink(h, org.orgId, token, matterId, {
      linkType: 'MEDIA_SESSION',
      targetId: session.mediaSessionId,
    });
    await addLink(h, org.orgId, token, matterId, { linkType: 'FILE', targetId: file.id });

    const res = await bulkLegalHold(h, org.orgId, token, matterId, { reason: 'litigation hold' });
    expect(res.status).toBe(200);
    // 1 session × 2 dataClasses (RECORDING + CHAT) + 1 file = 3 scopes.
    expect(res.body['scopeCount']).toBe(3);
    expect(res.body['placedCount']).toBe(3);

    // The recording's legalHold column flipped (the 014 seam) — proves the hold reached the data.
    const held = await h.prisma.vmRecording.findUnique({ where: { id: recording.id } });
    expect(held?.legalHold).toBe(true);
    const heldFile = await h.prisma.file.findUnique({ where: { id: file.id } });
    expect(heldFile?.legalHold).toBe(true);

    // The bulk summary AND each per-scope hold are audited.
    const bulk = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'matter.legal_hold_bulk_placed',
      targetId: matterId,
    });
    expect(bulk.length).toBe(1);
    const perScope = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.legal_hold.placed',
    });
    expect(perScope.length).toBeGreaterThanOrEqual(3);

    // Idempotent re-run: the same scope count, still placed (no dup holds).
    const rerun = await bulkLegalHold(h, org.orgId, token, matterId, { reason: 'litigation hold' });
    expect(rerun.status).toBe(200);
    expect(rerun.body['placedCount']).toBe(3);
  });

  // --- lifecycle + tenant isolation -------------------------------------------

  it('closes a matter (guarded OPEN → CLOSED; double-close → 409); a closed matter refuses new exhibits/certifications', async () => {
    const matter = (await createMatter(h, org.orgId, token)).body;
    const matterId = matter['id'] as string;
    const closed = await closeMatter(h, org.orgId, token, matterId);
    expect(closed.status).toBe(200);
    expect(closed.body['status']).toBe('CLOSED');

    const again = await closeMatter(h, org.orgId, token, matterId);
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('MATTER_ALREADY_CLOSED');

    const session = await seedSession(h, org);
    const recording = await seedFinalizedRecording(h, org, session);
    const exhibit = await introduceExhibit(h, org.orgId, token, matterId, {
      sourceType: 'RECORDING',
      sourceId: recording.id,
    });
    expect(exhibit.status).toBe(409);
    expect(exhibit.body['code']).toBe('MATTER_CLOSED');

    const cert = await certifyRecording(h, org.orgId, token, matterId, {
      recordingId: recording.id,
    });
    expect(cert.status).toBe(409);
    expect(cert.body['code']).toBe('MATTER_CLOSED');
  });

  it('INV-MATTER-TENANT-ISOLATED: a foreign-org matter / exhibit / certification is unreachable (404)', async () => {
    const other = await createOrgWithOwner(h);
    const otherMatter = (await createMatter(h, other.orgId, other.owner.accessToken)).body;
    const otherId = otherMatter['id'] as string;

    // Org-A token addressing org-B's matter → 404 on every read/write path.
    expect((await getMatter(h, org.orgId, token, otherId)).status).toBe(404);
    expect((await listExhibits(h, org.orgId, token, otherId)).status).toBe(404);
    expect((await listCertifications(h, org.orgId, token, otherId)).status).toBe(404);
    expect((await closeMatter(h, org.orgId, token, otherId)).status).toBe(404);
    expect(
      (
        await addLink(h, org.orgId, token, otherId, {
          linkType: 'MEETING',
          targetId: randomUUID(),
        })
      ).status,
    ).toBe(404);
  });
});
