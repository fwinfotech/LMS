/**
 * Feature 036 — matter / case-management authorization (US5; FR-009). Default-deny + the Auditor
 * read-only invariant on every surface:
 *  - INV-MATTER-DEFAULT-DENY: a non-matter:manage actor is 403 PERMISSION_DENIED on every write
 *    (create/update/close/link/exhibit/certify/bulk-hold); an Owner/Admin without MFA is 403
 *    MFA_ENROLLMENT_REQUIRED (matter:manage is privileged).
 *  - INV-AUDITOR-READS: an AUDITOR succeeds on every read (matters/exhibits/certifications) but
 *    mutates nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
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
  listMatters,
  seedFinalizedRecording,
  seedSession,
  updateMatter,
} from './matters-helpers.js';

describe('feature 036 — matter RBAC (US5, FR-009)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: SeededMember;
  let host: SeededMember;
  let matterId: string;
  let recordingId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
    host = await seedMemberWithSession(h, org.orgId, 'HOST', { mfaEnabled: true });

    const matter = (await createMatter(h, org.orgId, org.owner.accessToken)).body;
    matterId = matter['id'] as string;
    const session = await seedSession(h, org);
    recordingId = (await seedFinalizedRecording(h, org, session)).id;
  });

  afterAll(async () => {
    await h.close();
  });

  it('INV-AUDITOR-READS: an AUDITOR can read matters / exhibits / certifications', async () => {
    expect((await listMatters(h, org.orgId, auditor.accessToken)).status).toBe(200);
    expect((await getMatter(h, org.orgId, auditor.accessToken, matterId)).status).toBe(200);
    expect((await listExhibits(h, org.orgId, auditor.accessToken, matterId)).status).toBe(200);
    expect((await listCertifications(h, org.orgId, auditor.accessToken, matterId)).status).toBe(
      200,
    );
  });

  it('INV-MATTER-DEFAULT-DENY: an AUDITOR is 403 PERMISSION_DENIED on every write', async () => {
    const writes: Array<() => Promise<{ status: number; body: Record<string, unknown> }>> = [
      () => createMatter(h, org.orgId, auditor.accessToken),
      () => updateMatter(h, org.orgId, auditor.accessToken, matterId, { title: 'x' }),
      () => closeMatter(h, org.orgId, auditor.accessToken, matterId),
      () =>
        addLink(h, org.orgId, auditor.accessToken, matterId, {
          linkType: 'RECORDING',
          targetId: recordingId,
        }),
      () =>
        introduceExhibit(h, org.orgId, auditor.accessToken, matterId, {
          sourceType: 'RECORDING',
          sourceId: recordingId,
        }),
      () => certifyRecording(h, org.orgId, auditor.accessToken, matterId, { recordingId }),
      () => bulkLegalHold(h, org.orgId, auditor.accessToken, matterId),
    ];
    for (const write of writes) {
      const res = await write();
      expect(res.status).toBe(403);
      expect(res.body['code']).toBe('PERMISSION_DENIED');
    }
  });

  it('INV-MATTER-DEFAULT-DENY: a HOST (no matter:* permission) is 403 on reads AND writes', async () => {
    expect((await listMatters(h, org.orgId, host.accessToken)).status).toBe(403);
    expect((await getMatter(h, org.orgId, host.accessToken, matterId)).status).toBe(403);
    const write = await createMatter(h, org.orgId, host.accessToken);
    expect(write.status).toBe(403);
    expect(write.body['code']).toBe('PERMISSION_DENIED');
  });

  it('matter:manage is PRIVILEGED: an Owner without MFA is 403 MFA_ENROLLMENT_REQUIRED on a write', async () => {
    // A fresh org whose owner has NO MFA — the privileged gate must refuse the write.
    const noMfa = await createOrgWithOwner(h);
    await h.prisma.vmAccount.update({
      where: { id: noMfa.owner.accountId },
      data: { mfaState: 'DISABLED', mfaEnabledAt: null },
    });
    const res = await createMatter(h, noMfa.orgId, noMfa.owner.accessToken);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');

    // The READ surface is NOT privileged — the same no-MFA owner can read.
    expect((await listMatters(h, noMfa.orgId, noMfa.owner.accessToken)).status).toBe(200);
  });
});
