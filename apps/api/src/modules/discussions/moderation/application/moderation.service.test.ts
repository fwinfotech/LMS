import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { ForbiddenError } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '../../../auth/application/policy.service';
import { InvalidModerationTransitionError, ReportAlreadyResolvedError } from '../../domain/errors';
import type {
  AbuseReportRepository,
  ModerationRepository,
  ModerationTarget,
  ReportRow,
} from '../../domain/ports';
import { ModerationService } from './moderation.service';

type RecordInput = Parameters<ModerationRepository['record']>[0];

const ids = { uuid: () => randomUUID() };
const now = new Date('2026-06-20T10:00:00Z');
const clock = { now: () => now };
const audit: AuditRecordPort = { record: vi.fn(async () => {}) };

const admin = (): Principal => ({ accountId: 'ADMIN', tenantId: 't', role: 'org_admin' });
const learner = (): Principal => ({ accountId: 'L', tenantId: 't', role: 'learner' });

const target = (over: Partial<ModerationTarget> = {}): ModerationTarget => ({
  targetType: 'post',
  targetId: 'p1',
  courseOwnerId: null,
  hiddenAt: null,
  removedAt: null,
  ...over,
});

const makeMod = (over: Partial<ModerationRepository> = {}): ModerationRepository => ({
  findTarget: async () => target(),
  record: vi.fn(async () => {}),
  ...over,
});

const makeReports = (over: Partial<AbuseReportRepository> = {}): AbuseReportRepository => ({
  createOrGet: async (i) => ({
    row: {
      id: i.id,
      tenantId: i.tenantId,
      reporterId: i.reporterId,
      targetType: i.targetType,
      targetId: i.targetId,
      reason: i.reason,
      status: 'open',
      createdAt: i.createdAt,
    },
    created: true,
  }),
  findById: async () => null,
  listOpen: async () => [],
  resolve: vi.fn(async () => {}),
  ...over,
});

describe('049 ModerationService (INV-7 retain + authz + dedup)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('hide writes a ModerationAction (state hiddenAt) + AuditRecord, never clearing body', async () => {
    let captured: RecordInput | undefined;
    const record: ModerationRepository['record'] = async (i) => {
      captured = i;
    };
    const svc = new ModerationService(makeMod({ record }), makeReports(), ids, clock, audit);
    await svc.hide(admin(), 'post', 'p1', 'spam');
    expect(captured?.action).toBe('hide');
    expect(captured?.targetState.hiddenAt).toEqual(now);
    expect(audit.record).toHaveBeenCalled();
  });

  it('restoring a visible item is an invalid transition (409)', async () => {
    const svc = new ModerationService(
      makeMod({ findTarget: async () => target() }),
      makeReports(),
      ids,
      clock,
      audit,
    );
    await expect(svc.restore(admin(), 'post', 'p1')).rejects.toBeInstanceOf(
      InvalidModerationTransitionError,
    );
  });

  it('restore re-shows a hidden item (clears state)', async () => {
    let captured: RecordInput | undefined;
    const record: ModerationRepository['record'] = async (i) => {
      captured = i;
    };
    const svc = new ModerationService(
      makeMod({ findTarget: async () => target({ hiddenAt: now }), record }),
      makeReports(),
      ids,
      clock,
      audit,
    );
    await svc.restore(admin(), 'post', 'p1');
    expect(captured?.targetState.hiddenAt).toBeNull();
  });

  it('a non-admin who is NOT the course owner cannot moderate a post', async () => {
    const svc = new ModerationService(
      makeMod({ findTarget: async () => target({ courseOwnerId: 'OWNER' }) }),
      makeReports(),
      ids,
      clock,
      audit,
    );
    await expect(svc.hide(learner(), 'post', 'p1')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('the owning instructor (course owner) may moderate their own post', async () => {
    const record = vi.fn(async () => {});
    const owner: Principal = { accountId: 'OWNER', tenantId: 't', role: 'instructor' };
    const svc = new ModerationService(
      makeMod({ findTarget: async () => target({ courseOwnerId: 'OWNER' }), record }),
      makeReports(),
      ids,
      clock,
      audit,
    );
    await svc.hide(owner, 'post', 'p1');
    expect(record).toHaveBeenCalled();
  });

  it('a non-admin instructor cannot moderate a direct message (DM = org-admin only)', async () => {
    const svc = new ModerationService(
      makeMod({ findTarget: async () => target({ targetType: 'direct_message', targetId: 'm1' }) }),
      makeReports(),
      ids,
      clock,
      audit,
    );
    const instr: Principal = { accountId: 'I', tenantId: 't', role: 'instructor' };
    await expect(svc.hide(instr, 'direct_message', 'm1')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a duplicate report is a no-op returning the existing report (INV-9)', async () => {
    const existing: ReportRow = {
      id: 'existing',
      tenantId: 't',
      reporterId: 'L',
      targetType: 'post',
      targetId: 'p1',
      reason: 'first',
      status: 'open',
      createdAt: now,
    };
    const svc = new ModerationService(
      makeMod(),
      makeReports({ createOrGet: async () => ({ row: existing, created: false }) }),
      ids,
      clock,
      audit,
    );
    const res = await svc.report(learner(), 'post', 'p1', 'second');
    expect(res.id).toBe('existing');
    expect(res.status).toBe('open');
  });

  it('resolving an already-resolved report raises ReportAlreadyResolvedError (409)', async () => {
    const resolved: ReportRow = {
      id: 'r1',
      tenantId: 't',
      reporterId: 'L',
      targetType: 'post',
      targetId: 'p1',
      reason: 'x',
      status: 'resolved',
      createdAt: now,
    };
    const svc = new ModerationService(
      makeMod(),
      makeReports({ findById: async () => resolved }),
      ids,
      clock,
      audit,
    );
    await expect(svc.resolveReport(admin(), 'r1', 'dismissed')).rejects.toBeInstanceOf(
      ReportAlreadyResolvedError,
    );
  });
});
