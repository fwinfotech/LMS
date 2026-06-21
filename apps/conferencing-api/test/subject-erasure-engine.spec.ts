/**
 * Feature 020 (T017–T019) — the Subject-Data Erasure engine: the DPDP s.12 executor
 * that replaces the no-op `RecordOnlyErasureAdapter`. Safety invariants proven here:
 *   ERASURE-COMPLETE     — after erasure no original account PII is recoverable.
 *   APPEND-ONLY-SURVIVES — the erasure ledger is UPDATE/DELETE-refused; audit rows persist.
 *   TENANT-ISOLATED      — an org may only erase its own member (not-in-org → no effect).
 *   IDEMPOTENT           — a retry of the same (org, requestId) re-runs nothing (one ledger row).
 *   PARTIAL (fail-isolated) — a sole-owner erasure throws LAST_OWNER, recorded as PARTIAL, not silent.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ErasureOrchestratorService } from '../src/erasure/erasure-orchestrator.service.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('Subject-data erasure engine (feature 020)', () => {
  let h: Harness;
  let org: TestOrg;
  let orchestrator: ErasureOrchestratorService;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    orchestrator = h.app.get(ErasureOrchestratorService);
  });

  afterAll(async () => {
    await h.close();
  });

  function executeFor(
    accountId: string,
    organizationId: string,
    requestId: string,
  ): ReturnType<ErasureOrchestratorService['execute']> {
    return orchestrator.execute({
      organizationId,
      requestId,
      subjectKey: `acct:${accountId}`,
      subjectType: 'ACCOUNT',
      subjectAccountId: accountId,
      subjectGuestId: null,
      actorAccountId: org.owner.accountId,
      reason: 'data principal requested erasure',
      correlationId: `corr-${requestId}`,
    });
  }

  it('ERASURE-COMPLETE: an account subject is pseudonymized + a PII-free ledger is written', async () => {
    const member = await addMember(h, org, 'HOST', { displayName: 'Subject Member' });
    const originalEmail = member.email;

    const result = await executeFor(member.accountId, org.orgId, `req-${member.accountId}`);
    expect(result.status).toBe('EXECUTED');
    expect(result.idempotentReplay).toBe(false);

    const account = await h.prisma.vmAccount.findUniqueOrThrow({ where: { id: member.accountId } });
    expect(account.email).toBe(`erased+${member.accountId}@erased.invalid`);
    expect(account.email).not.toBe(originalEmail);
    expect(account.displayName).toBe('Erased user');
    expect(account.erasedAt).not.toBeNull();
    expect(account.mfaSecretEnc).toBeNull();

    // The ledger records WHAT happened — counts + action only, never the PII.
    const execution = await h.prisma.erasureExecution.findFirstOrThrow({
      where: { organizationId: org.orgId, requestId: `req-${member.accountId}` },
      include: { items: true },
    });
    expect(execution.status).toBe('EXECUTED');
    expect(execution.subjectKey).toBe(`acct:${member.accountId}`);
    const accountItem = execution.items.find((i) => i.domain === 'ACCOUNT');
    expect(accountItem?.action).toBe('PSEUDONYMIZED');
    expect(accountItem?.affectedCount).toBe(1);
    // No item field carries the email/displayName.
    const serialized = JSON.stringify(execution);
    expect(serialized).not.toContain(originalEmail);
    expect(serialized).not.toContain('Subject Member');

    // The account.erased audit event was written and survives (Article XIV).
    const audited = await findAuditEvents(h, {
      action: 'account.erased',
      actorAccountId: member.accountId,
    });
    expect(audited.length).toBeGreaterThanOrEqual(1);
  });

  it('IDEMPOTENT: re-running the same (org, requestId) re-runs nothing — one execution row', async () => {
    const member = await addMember(h, org, 'HOST', { displayName: 'Idem Member' });
    const requestId = `idem-${member.accountId}`;

    const first = await executeFor(member.accountId, org.orgId, requestId);
    expect(first.idempotentReplay).toBe(false);
    const second = await executeFor(member.accountId, org.orgId, requestId);
    expect(second.idempotentReplay).toBe(true);
    expect(second.executionId).toBe(first.executionId);

    const count = await h.prisma.erasureExecution.count({
      where: { organizationId: org.orgId, requestId },
    });
    expect(count).toBe(1);
  });

  it('APPEND-ONLY-SURVIVES: the erasure ledger refuses UPDATE/DELETE at the DB level', async () => {
    const member = await addMember(h, org, 'HOST', { displayName: 'AppendOnly Member' });
    await executeFor(member.accountId, org.orgId, `ao-${member.accountId}`);
    const execution = await h.prisma.erasureExecution.findFirstOrThrow({
      where: { organizationId: org.orgId, requestId: `ao-${member.accountId}` },
    });

    await expect(
      h.prisma.erasureExecution.update({
        where: { id: execution.id },
        data: { status: 'NOOP' },
      }),
    ).rejects.toThrow();
    await expect(
      h.prisma.erasureExecution.delete({ where: { id: execution.id } }),
    ).rejects.toThrow();
  });

  it('TENANT-ISOLATED: an org cannot erase an account that is not its member', async () => {
    const otherOrg = await createOrgWithOwner(h);
    const outsider = await addMember(h, otherOrg, 'HOST', { displayName: 'Outsider' });

    // org (not otherOrg) attempts to erase otherOrg's member.
    const result = await executeFor(outsider.accountId, org.orgId, `xtenant-${outsider.accountId}`);
    expect(result.status).toBe('NOOP');

    const account = await h.prisma.vmAccount.findUniqueOrThrow({ where: { id: outsider.accountId } });
    expect(account.erasedAt).toBeNull();
    expect(account.displayName).toBe('Outsider');

    const accountItem = await h.prisma.erasureItem.findFirstOrThrow({
      where: { execution: { requestId: `xtenant-${outsider.accountId}` }, domain: 'ACCOUNT' },
    });
    expect(accountItem.action).toBe('NONE');
    expect(accountItem.detail).toBe('not-in-org');
  });

  it('PARTIAL (fail-isolated): a sole-owner erasure is refused (LAST_OWNER) and recorded PARTIAL, not silent', async () => {
    const soloOrg = await createOrgWithOwner(h);
    const result = await executeFor(
      soloOrg.owner.accountId,
      soloOrg.orgId,
      `solo-${soloOrg.owner.accountId}`,
    );
    expect(result.status).toBe('PARTIAL');

    // The owner account is NOT erased (the org must transfer ownership first).
    const owner = await h.prisma.vmAccount.findUniqueOrThrow({
      where: { id: soloOrg.owner.accountId },
    });
    expect(owner.erasedAt).toBeNull();

    const accountItem = await h.prisma.erasureItem.findFirstOrThrow({
      where: { execution: { requestId: `solo-${soloOrg.owner.accountId}` }, domain: 'ACCOUNT' },
    });
    expect(accountItem.action).toBe('FAILED');
  });
});
