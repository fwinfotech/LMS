import type { AuditRecord, AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import type {
  LiftedHoldView,
  PlacedHoldView,
} from '../../legal-hold/application/legal-hold.service';
import { LegalHoldService } from '../../legal-hold/application/legal-hold.service';
import { InvalidRecoveryStateError, RecoveryForbiddenError } from '../domain/errors';
import type {
  DeadLetterSource,
  OperatorGrantRepository,
  OperatorGrantRow,
  ParkedDeliverySource,
  RecoverableRequestSource,
  RecoveryConfig,
  RecoveryResolutionRepository,
  RecoveryResolutionRow,
  ReplayResendPort,
  RequestRetryPort,
} from '../domain/ports';
import { OperatorRecoveryService } from './operator-recovery.service';

// ── Fakes ───────────────────────────────────────────────────────────────────────────────────────────

const fixedNow = new Date('2026-06-20T00:00:00.000Z');
const clock: Clock = { now: () => fixedNow };
let seq = 0;
const ids: IdGenerator = { uuid: () => `id-${++seq}` };

class FakeAudit implements AuditRecordPort {
  records: AuditRecord[] = [];
  async record(record: AuditRecord): Promise<void> {
    this.records.push(record);
  }
}

interface MutableGrant {
  id: string;
  tenantId: string;
  accountId: string;
  grantedBy: string;
  grantedAt: Date;
  revokedAt: Date | null;
}

class FakeGrants implements OperatorGrantRepository {
  rows: MutableGrant[] = [];
  async grant(input: {
    id: string;
    tenantId: string;
    accountId: string;
    grantedBy: string;
    grantedAt: Date;
  }): Promise<OperatorGrantRow> {
    const row: MutableGrant = { ...input, revokedAt: null };
    this.rows.push(row);
    return row;
  }
  async findLiveGrant(tenantId: string, accountId: string): Promise<OperatorGrantRow | null> {
    return (
      this.rows.find(
        (r) => r.tenantId === tenantId && r.accountId === accountId && r.revokedAt === null,
      ) ?? null
    );
  }
  async findById(tenantId: string, id: string): Promise<OperatorGrantRow | null> {
    return this.rows.find((r) => r.tenantId === tenantId && r.id === id) ?? null;
  }
  async revoke(tenantId: string, id: string, revokedAt: Date): Promise<OperatorGrantRow> {
    const row = this.rows.find((r) => r.tenantId === tenantId && r.id === id);
    if (!row) throw new Error('not found');
    row.revokedAt = revokedAt;
    return row;
  }
  async listActive(tenantId: string): Promise<readonly OperatorGrantRow[]> {
    return this.rows.filter((r) => r.tenantId === tenantId && r.revokedAt === null);
  }
}

class FakeResolutions implements RecoveryResolutionRepository {
  rows: RecoveryResolutionRow[] = [];
  async record(input: RecoveryResolutionRow): Promise<RecoveryResolutionRow> {
    const existing = this.rows.find(
      (r) =>
        r.tenantId === input.tenantId &&
        r.sourceKind === input.sourceKind &&
        r.sourceId === input.sourceId,
    );
    if (existing) return existing;
    this.rows.push(input);
    return input;
  }
  async find(
    tenantId: string,
    sourceKind: RecoveryResolutionRow['sourceKind'],
    sourceId: string,
  ): Promise<RecoveryResolutionRow | null> {
    return (
      this.rows.find(
        (r) => r.tenantId === tenantId && r.sourceKind === sourceKind && r.sourceId === sourceId,
      ) ?? null
    );
  }
  async resolvedIds(
    tenantId: string,
    sourceKind: RecoveryResolutionRow['sourceKind'],
  ): Promise<readonly string[]> {
    return this.rows
      .filter((r) => r.tenantId === tenantId && r.sourceKind === sourceKind)
      .map((r) => r.sourceId);
  }
}

const operator: Principal = { accountId: 'op1', tenantId: 't1', role: 'super_admin' };
const orgAdmin: Principal = { accountId: 'admin1', tenantId: 't1', role: 'org_admin' };

const config: RecoveryConfig = { bulkMax: 100, resendRate: 5 };

const makeService = (over: {
  deadLetters?: Partial<DeadLetterSource>;
  deliveries?: Partial<ParkedDeliverySource>;
  requests?: Partial<RecoverableRequestSource>;
  replayResend?: Partial<ReplayResendPort>;
  requestRetry?: Partial<RequestRetryPort>;
  legalHolds?: Partial<LegalHoldService>;
  grants?: FakeGrants;
  resolutions?: FakeResolutions;
  audit?: FakeAudit;
}) => {
  const grants = over.grants ?? new FakeGrants();
  const resolutions = over.resolutions ?? new FakeResolutions();
  const audit = over.audit ?? new FakeAudit();
  const deadLetters: DeadLetterSource = {
    list: vi.fn(),
    findDeadById: vi.fn().mockResolvedValue(null),
    ...over.deadLetters,
  } as DeadLetterSource;
  const deliveries: ParkedDeliverySource = {
    list: vi.fn(),
    findDeadById: vi.fn().mockResolvedValue(null),
    ...over.deliveries,
  } as ParkedDeliverySource;
  const requests: RecoverableRequestSource = {
    list: vi.fn(),
    findById: vi.fn().mockResolvedValue(null),
    ...over.requests,
  } as RecoverableRequestSource;
  const replayResend: ReplayResendPort = {
    resetDeadEvent: vi.fn().mockResolvedValue(true),
    resetDeadDelivery: vi.fn().mockResolvedValue(true),
    ...over.replayResend,
  } as ReplayResendPort;
  const requestRetry: RequestRetryPort = {
    retry: vi.fn().mockResolvedValue(undefined),
    ...over.requestRetry,
  } as RequestRetryPort;
  const legalHolds = {
    place: vi.fn(),
    lift: vi.fn(),
    list: vi.fn(),
    ...over.legalHolds,
  } as unknown as LegalHoldService;

  const svc = new OperatorRecoveryService(
    grants,
    resolutions,
    deadLetters,
    deliveries,
    requests,
    replayResend,
    requestRetry,
    config,
    legalHolds,
    new PolicyService(),
    audit,
    clock,
    ids,
  );
  return {
    svc,
    grants,
    resolutions,
    audit,
    deadLetters,
    deliveries,
    requests,
    replayResend,
    requestRetry,
    legalHolds,
  };
};

beforeEach(() => {
  seq = 0;
});

describe('OperatorRecoveryService — authority (FR-014)', () => {
  it('refuses a non-operator on a recovery action', async () => {
    const { svc } = makeService({});
    await expect(svc.listDeadLetter(orgAdmin, { limit: 20 }, { resolved: false })).rejects.toThrow(
      RecoveryForbiddenError,
    );
  });

  it('allows an account that holds a live grant', async () => {
    const grants = new FakeGrants();
    await grants.grant({
      id: 'g1',
      tenantId: 't1',
      accountId: 'admin1',
      grantedBy: 'root',
      grantedAt: fixedNow,
    });
    const list = vi.fn().mockResolvedValue({ items: [], nextCursor: null });
    const { svc } = makeService({ grants, deadLetters: { list } });
    await expect(svc.listDeadLetter(orgAdmin, { limit: 20 }, { resolved: false })).resolves.toEqual(
      { items: [], nextCursor: null },
    );
  });
});

describe('replay (FR-002/003/013)', () => {
  it('resets a dead row and audits recovery.replayed', async () => {
    const findDeadById = vi
      .fn()
      .mockResolvedValue({ id: 'e1', aggregateType: 'X', aggregateId: 'a1' });
    const resetDeadEvent = vi.fn().mockResolvedValue(true);
    const { svc, audit } = makeService({
      deadLetters: { findDeadById },
      replayResend: { resetDeadEvent },
    });
    const r = await svc.replay(operator, 'e1');
    expect(r).toEqual({ id: 'e1', outcome: 'requeued' });
    expect(resetDeadEvent).toHaveBeenCalledWith('t1', 'e1');
    expect(audit.records.map((x) => x.action)).toContain('recovery.replayed');
  });

  it('refuses a missing-origin entry, marks it unresolvable, and retains it (FR-013)', async () => {
    const findDeadById = vi.fn().mockResolvedValue(null);
    const { svc, resolutions, audit } = makeService({ deadLetters: { findDeadById } });
    const r = await svc.replay(operator, 'gone');
    expect(r).toEqual({ id: 'gone', outcome: 'refused', reasonCode: 'origin_missing' });
    expect(resolutions.rows).toHaveLength(1);
    expect(resolutions.rows[0]?.resolution).toBe('unresolvable');
    expect(audit.records.map((x) => x.action)).toContain('recovery.marked_unresolvable');
  });

  it('refuses replay of an already-resolved entry', async () => {
    const resolutions = new FakeResolutions();
    resolutions.rows.push({
      id: 'r1',
      tenantId: 't1',
      sourceKind: 'outbox_event',
      sourceId: 'e1',
      resolution: 'unresolvable',
      reasonCode: 'origin_missing',
      resolvedBy: 'op1',
      resolvedAt: fixedNow,
    });
    const { svc } = makeService({ resolutions });
    const r = await svc.replay(operator, 'e1');
    expect(r.outcome).toBe('refused');
    expect(r.reasonCode).toBe('already_unresolvable');
  });
});

describe('bulkReplay (FR-004/016)', () => {
  it('refuses an over-ceiling bulk BEFORE any work (FR-016)', async () => {
    const resetDeadEvent = vi.fn();
    const { svc } = makeService({ replayResend: { resetDeadEvent } });
    const ids101 = Array.from({ length: 101 }, (_, i) => `e${i}`);
    await expect(svc.bulkReplay(operator, ids101)).rejects.toThrow(/ceiling/);
    expect(resetDeadEvent).not.toHaveBeenCalled();
  });

  it('returns a per-item outcome (FR-004)', async () => {
    const findDeadById = vi
      .fn()
      .mockResolvedValueOnce({ id: 'e1', aggregateType: 'X', aggregateId: 'a' })
      .mockResolvedValueOnce(null);
    const { svc } = makeService({ deadLetters: { findDeadById } });
    const results = await svc.bulkReplay(operator, ['e1', 'e2']);
    expect(results[0]).toEqual({ id: 'e1', outcome: 'requeued' });
    expect(results[1]).toEqual({ id: 'e2', outcome: 'refused', reasonCode: 'origin_missing' });
  });
});

describe('resend (FR-006/007) — never mutates payload/signature', () => {
  it('resets the delivery with payload/signature untouched and audits recovery.resent', async () => {
    const findDeadById = vi.fn().mockResolvedValue({ id: 'd1', endpointId: 'ep1' });
    const resetDeadDelivery = vi.fn().mockResolvedValue(true);
    const { svc, audit } = makeService({
      deliveries: { findDeadById },
      replayResend: { resetDeadDelivery },
    });
    const r = await svc.resend(operator, 'd1');
    expect(r).toEqual({ id: 'd1', outcome: 'resent' });
    // payload + signature are never arguments to the reset path (offset only).
    expect(resetDeadDelivery).toHaveBeenCalledWith('t1', 'd1', 0);
    const resent = audit.records.find((x) => x.action === 'recovery.resent');
    expect(resent).toBeDefined();
    // No PII/secret in audit — ids/counts only (FR-011).
    expect(JSON.stringify(resent?.metadata)).not.toMatch(/signature|payload/i);
  });

  it('paces a bulk re-send per destination by the pace interval (FR-007)', async () => {
    const findDeadById = vi
      .fn()
      .mockResolvedValueOnce({ id: 'd1', endpointId: 'epA' })
      .mockResolvedValueOnce({ id: 'd1', endpointId: 'epA' }) // findDeadById called twice per item path
      .mockResolvedValueOnce({ id: 'd2', endpointId: 'epA' })
      .mockResolvedValueOnce({ id: 'd2', endpointId: 'epA' });
    const offsets: number[] = [];
    const resetDeadDelivery = vi.fn().mockImplementation((_t, _id, offset: number) => {
      offsets.push(offset);
      return Promise.resolve(true);
    });
    const { svc } = makeService({
      deliveries: { findDeadById },
      replayResend: { resetDeadDelivery },
    });
    await svc.bulkResend(operator, ['d1', 'd2']);
    // 5/s → 200ms interval; first to epA at 0ms, second at 200ms.
    expect(offsets).toEqual([0, 200]);
  });
});

describe('retryRequest (FR-009) — only set-aside is retryable', () => {
  it('resumes a set-aside request and audits', async () => {
    const findById = vi
      .fn()
      .mockResolvedValueOnce({ id: 'rq1', kind: 'export', subjectId: 's1', status: 'failed' })
      .mockResolvedValueOnce({ id: 'rq1', kind: 'export', subjectId: 's1', status: 'completed' });
    const retry = vi.fn().mockResolvedValue(undefined);
    const { svc, audit } = makeService({ requests: { findById }, requestRetry: { retry } });
    const r = await svc.retryRequest(operator, 'rq1');
    expect(retry).toHaveBeenCalledWith('t1', 'export', 'rq1');
    expect(r.state).toBe('complete');
    expect(audit.records.map((x) => x.action)).toContain('recovery.request_retried');
  });

  it('refuses a completed request with 409', async () => {
    const findById = vi
      .fn()
      .mockResolvedValue({ id: 'rq1', kind: 'export', subjectId: 's1', status: 'completed' });
    const { svc } = makeService({ requests: { findById } });
    await expect(svc.retryRequest(operator, 'rq1')).rejects.toThrow(InvalidRecoveryStateError);
  });

  it('refuses a held request with 409', async () => {
    const findById = vi
      .fn()
      .mockResolvedValue({ id: 'rq1', kind: 'erasure', subjectId: 's1', status: 'held' });
    const { svc } = makeService({ requests: { findById } });
    await expect(svc.retryRequest(operator, 'rq1')).rejects.toThrow(InvalidRecoveryStateError);
  });
});

describe('legal hold (FR-010) — operator-gated, delegates to 037 LegalHoldService', () => {
  it('places a hold and audits recovery.hold_placed', async () => {
    const placedView: PlacedHoldView = {
      id: 'h1',
      subjectId: 's1',
      reason: 'litigation',
      placedAt: fixedNow.toISOString(),
      active: true,
    };
    const place = vi.fn().mockResolvedValue(placedView);
    const { svc, audit } = makeService({ legalHolds: { place } });
    const r = await svc.placeHold(operator, 's1', 'litigation');
    expect(place).toHaveBeenCalledWith(operator, 's1', 'litigation');
    expect(r).toEqual(placedView);
    expect(audit.records.map((x) => x.action)).toContain('recovery.hold_placed');
  });

  it('releases a hold and audits recovery.hold_released', async () => {
    const lifted: LiftedHoldView = {
      id: 'h1',
      subjectId: 's1',
      reason: 'litigation',
      placedAt: fixedNow.toISOString(),
      active: false,
      liftedAt: fixedNow.toISOString(),
      liftedById: 'op1',
    };
    const lift = vi.fn().mockResolvedValue(lifted);
    const { svc, audit } = makeService({ legalHolds: { lift } });
    const r = await svc.releaseHold(operator, 'h1');
    expect(lift).toHaveBeenCalledWith(operator, 'h1');
    expect(r).toEqual(lifted);
    expect(audit.records.map((x) => x.action)).toContain('recovery.hold_released');
  });

  it('refuses a non-operator placing a hold', async () => {
    const place = vi.fn();
    const { svc } = makeService({ legalHolds: { place } });
    await expect(svc.placeHold(orgAdmin, 's1', 'litigation')).rejects.toThrow(
      RecoveryForbiddenError,
    );
    expect(place).not.toHaveBeenCalled();
  });
});

describe('operator-grant admin (FR-014) — member-manager gated, not operator-gated', () => {
  it('grants to a member-manager and audits', async () => {
    const { svc, grants, audit } = makeService({});
    const r = await svc.grantOperator(orgAdmin, 'target1');
    expect(r.accountId).toBe('target1');
    expect(grants.rows).toHaveLength(1);
    expect(audit.records.map((x) => x.action)).toContain('recovery.operator_granted');
  });

  it('refuses a duplicate live grant (409)', async () => {
    const grants = new FakeGrants();
    const { svc } = makeService({ grants });
    await svc.grantOperator(orgAdmin, 'target1');
    await expect(svc.grantOperator(orgAdmin, 'target1')).rejects.toThrow(InvalidRecoveryStateError);
  });

  it('refuses a non-member-manager (learner) from granting (403)', async () => {
    const learner: Principal = { accountId: 'l1', tenantId: 't1', role: 'learner' };
    const { svc } = makeService({});
    await expect(svc.grantOperator(learner, 'target1')).rejects.toThrow(RecoveryForbiddenError);
  });

  it('revoke sets revokedAt and denies subsequent recovery', async () => {
    const grants = new FakeGrants();
    const { svc } = makeService({ grants });
    const granted = await svc.grantOperator(orgAdmin, 'admin1');
    // admin1 now has a live grant → can operate
    const list = vi.fn().mockResolvedValue({ items: [], nextCursor: null });
    const { svc: svc2 } = makeService({ grants, deadLetters: { list } });
    await expect(
      svc2.listDeadLetter(orgAdmin, { limit: 20 }, { resolved: false }),
    ).resolves.toBeDefined();
    // revoke
    await svc.revokeOperator(orgAdmin, granted.id);
    await expect(svc2.listDeadLetter(orgAdmin, { limit: 20 }, { resolved: false })).rejects.toThrow(
      RecoveryForbiddenError,
    );
  });
});
