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
 * Feature 039 (T020) — interop IMPORT e2e. Proves the headline invariants:
 *   - DRY-RUN writes NOTHING + reports per-row validity (FR-007);
 *   - APPLY creates members via the existing invitation flow (FR-008/FR-009);
 *   - RE-APPLY of the same CSV is idempotent — zero additional rows (SC-001);
 *   - per-row outcomes are PII-MINIMIZED (a row sha256 + outcome/errorCode, never the raw email);
 *   - the import job/row ledger is TENANT-SCOPED (a foreign :orgId → 404);
 *   - DEFAULT-DENY (a non-interop:manage member → 403; the AUDITOR reads but cannot apply).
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

function rosterCsv(emails: readonly string[]): string {
  return ['email', ...emails].join('\n') + '\n';
}

async function countInvitations(org: TestOrg): Promise<number> {
  return h.prisma.invitation.count({ where: { organizationId: org.orgId } });
}

describe('interop import — CLIENT_ROSTER dry-run → apply → re-apply (idempotent)', () => {
  it('dry-run validates per-row + writes NO member/invitation row (FR-007)', async () => {
    const org = await createOrgWithOwner(h);
    const goodA = `import-a-${randomUUID().slice(0, 10)}@members.test`;
    const goodB = `import-b-${randomUUID().slice(0, 10)}@members.test`;
    const csv = rosterCsv([goodA, 'not-an-email', goodB]);

    const before = await countInvitations(org);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/interop/imports`, {
      token: org.owner.accessToken,
      body: { kind: 'CLIENT_ROSTER', dryRun: true, csv },
    });
    expect(res.status).toBe(201);
    expect(res.body['status']).toBe('DRY_RUN');
    expect(res.body['dryRun']).toBe(true);
    expect(res.body['totalRows']).toBe(3);
    expect(res.body['validRows']).toBe(2);
    expect(res.body['invalidRows']).toBe(1);

    // Per-row report: PII-MINIMIZED (a row sha256 + outcome; the raw email is NOT present).
    const rows = res.body['rows'] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r['outcome'] === 'VALID')).toHaveLength(2);
    const invalid = rows.find((r) => r['outcome'] === 'INVALID');
    expect(invalid?.['errorCode']).toBe('INVALID_EMAIL');
    expect(JSON.stringify(rows)).not.toContain(goodA);
    expect(JSON.stringify(rows)).not.toContain('not-an-email');

    // SC-002 — the DB is UNCHANGED by a dry-run.
    expect(await countInvitations(org)).toBe(before);

    // AUDITED PII-free.
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'interop.import_dry_run',
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(events)).not.toContain(goodA);
  });

  it('apply creates members via the invitation flow; re-apply is idempotent (zero new rows, SC-001)', async () => {
    const org = await createOrgWithOwner(h);
    const goodA = `apply-a-${randomUUID().slice(0, 10)}@members.test`;
    const goodB = `apply-b-${randomUUID().slice(0, 10)}@members.test`;
    const csv = rosterCsv([goodA, goodB]);

    const before = await countInvitations(org);
    const apply = await api(h, 'POST', `/orgs/${org.orgId}/interop/imports`, {
      token: org.owner.accessToken,
      body: { kind: 'CLIENT_ROSTER', dryRun: false, csv },
    });
    expect(apply.status).toBe(201);
    expect(apply.body['status']).toBe('APPLIED');
    expect(apply.body['appliedRows']).toBe(2);
    expect(apply.body['skippedRows']).toBe(0);
    const applyJobId = apply.body['id'] as string;

    // The invitation flow created exactly 2 invitations.
    expect(await countInvitations(org)).toBe(before + 2);
    // Each applied row carries a createdRef (the invitation id) — never PII.
    const rows = apply.body['rows'] as Array<Record<string, unknown>>;
    expect(rows.every((r) => r['outcome'] === 'APPLIED' && typeof r['createdRef'] === 'string')).toBe(
      true,
    );

    // RE-APPLY the IDENTICAL CSV → the SAME job (idempotency convergence) → ZERO new invitations.
    const reapply = await api(h, 'POST', `/orgs/${org.orgId}/interop/imports`, {
      token: org.owner.accessToken,
      body: { kind: 'CLIENT_ROSTER', dryRun: false, csv },
    });
    expect(reapply.status).toBe(201);
    expect(reapply.body['id']).toBe(applyJobId); // SAME job (the @@unique natural key)
    expect(await countInvitations(org)).toBe(before + 2); // zero additional rows (SC-001)
  });

  it('an already-present member is SKIPPED (idempotency); apply audits PII-free', async () => {
    const org = await createOrgWithOwner(h);
    // The Owner's own address is already an ACTIVE member → SKIPPED.
    const fresh = `skip-${randomUUID().slice(0, 10)}@members.test`;
    const csv = rosterCsv([org.owner.email, fresh]);

    const apply = await api(h, 'POST', `/orgs/${org.orgId}/interop/imports`, {
      token: org.owner.accessToken,
      body: { kind: 'CLIENT_ROSTER', dryRun: false, csv },
    });
    expect(apply.status).toBe(201);
    expect(apply.body['appliedRows']).toBe(1);
    expect(apply.body['skippedRows']).toBe(1);
    const rows = apply.body['rows'] as Array<Record<string, unknown>>;
    expect(rows.some((r) => r['outcome'] === 'SKIPPED')).toBe(true);

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'interop.import_applied',
    });
    expect(JSON.stringify(events)).not.toContain(org.owner.email);
  });
});

describe('interop import — STUDENT_ROSTER + GUEST_LIST selectors', () => {
  it('STUDENT_ROSTER requires a cohortId (boundary validation)', async () => {
    const org = await createOrgWithOwner(h);
    const csv = 'display_name\nDana\n';
    const res = await api(h, 'POST', `/orgs/${org.orgId}/interop/imports`, {
      token: org.owner.accessToken,
      body: { kind: 'STUDENT_ROSTER', dryRun: true, csv },
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('INTEROP_VALIDATION_FAILED');
  });

  it('GUEST_LIST requires a meetingRef (boundary validation)', async () => {
    const org = await createOrgWithOwner(h);
    const csv = 'display_name\nWitness One\n';
    const res = await api(h, 'POST', `/orgs/${org.orgId}/interop/imports`, {
      token: org.owner.accessToken,
      body: { kind: 'GUEST_LIST', dryRun: true, csv },
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('INTEROP_VALIDATION_FAILED');
  });

  it('GUEST_LIST apply creates guest authorizations via the existing flow', async () => {
    const org = await createOrgWithOwner(h);
    const meetingRef = `meeting-${randomUUID()}`;
    const csv = 'display_name\nWitness One\nWitness Two\n';
    const before = await h.prisma.guestJoinAuthorization.count({
      where: { organizationId: org.orgId },
    });
    const res = await api(h, 'POST', `/orgs/${org.orgId}/interop/imports`, {
      token: org.owner.accessToken,
      body: { kind: 'GUEST_LIST', dryRun: false, csv, meetingRef },
    });
    expect(res.status).toBe(201);
    expect(res.body['appliedRows']).toBe(2);
    const after = await h.prisma.guestJoinAuthorization.count({
      where: { organizationId: org.orgId },
    });
    expect(after).toBe(before + 2);
  });
});

describe('interop import — tenant isolation + default-deny', () => {
  it('a foreign org import job → 404 (tenant isolation)', async () => {
    const orgA = await createOrgWithOwner(h);
    const orgB = await createOrgWithOwner(h);
    const csv = rosterCsv([`x-${randomUUID().slice(0, 10)}@members.test`]);
    const made = await api(h, 'POST', `/orgs/${orgA.orgId}/interop/imports`, {
      token: orgA.owner.accessToken,
      body: { kind: 'CLIENT_ROSTER', dryRun: true, csv },
    });
    expect(made.status).toBe(201);
    const jobId = made.body['id'] as string;

    // orgB's owner reading orgA's job under orgB's path → the job is invisible (404), AND
    // orgB addressing orgA's path → default-deny.
    const viaOwnPath = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/interop/imports/${jobId}`,
      { token: orgB.owner.accessToken },
    );
    expect(viaOwnPath.status).toBe(404);
  });

  it('an AUDITOR can READ imports but cannot APPLY one (read-only invariant)', async () => {
    const org = await createOrgWithOwner(h);
    const auditor = await addMember(h, org, 'AUDITOR');
    const csv = rosterCsv([`aud-${randomUUID().slice(0, 10)}@members.test`]);

    const made = await api(h, 'POST', `/orgs/${org.orgId}/interop/imports`, {
      token: org.owner.accessToken,
      body: { kind: 'CLIENT_ROSTER', dryRun: true, csv },
    });
    expect(made.status).toBe(201);

    // AUDITOR READ → 200.
    const list = await api(h, 'GET', `/orgs/${org.orgId}/interop/imports`, {
      token: auditor.accessToken,
    });
    expect(list.status).toBe(200);

    // AUDITOR APPLY → 403 (default-deny).
    const denied = await api(h, 'POST', `/orgs/${org.orgId}/interop/imports`, {
      token: auditor.accessToken,
      body: { kind: 'CLIENT_ROSTER', dryRun: false, csv },
    });
    expect(denied.status).toBe(403);
  });

  it('a PARTICIPANT (no interop:*) → 403 on the read surface (default-deny)', async () => {
    const org = await createOrgWithOwner(h);
    const participant = await addMember(h, org, 'PARTICIPANT');
    const res = await api(h, 'GET', `/orgs/${org.orgId}/interop/imports`, {
      token: participant.accessToken,
    });
    expect(res.status).toBe(403);
  });
});
