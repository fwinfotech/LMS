import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../../common/tokens';
import type { Principal } from '../../../auth/application/policy.service';
import { atLeast } from '../../../auth/domain/role';
import { ABUSE_REPORT_REPOSITORY, MODERATION_REPOSITORY } from '../../discussions.tokens';
import { clampLimit, decodeCursor, encodeCursor, type Page } from '../../domain/cursor';
import { InvalidModerationTransitionError, ReportAlreadyResolvedError } from '../../domain/errors';
import type {
  AbuseReportRepository,
  ModerationActionKind,
  ModerationRepository,
  ModerationTarget,
  ModerationTargetType,
} from '../../domain/ports';

export interface ReportSummary {
  id: string;
  reporterId: string;
  targetType: ModerationTargetType;
  targetId: string;
  reason: string;
  status: string;
  createdAt: string;
}

/**
 * 049 — moderation + reporting. hide/remove/restore retain the original `body` (INV-7) and write an
 * append-only `ModerationAction` plus an `AuditRecord`. Post moderation = owning instructor or org-admin;
 * DM moderation = org-admin only (D9/FR-008). Reports are deduped per (reporter, target) (INV-9) and a
 * report resolution is a one-way open→resolved/dismissed transition.
 */
@Injectable()
export class ModerationService {
  constructor(
    @Inject(MODERATION_REPOSITORY) private readonly mod: ModerationRepository,
    @Inject(ABUSE_REPORT_REPOSITORY) private readonly reports: AbuseReportRepository,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async hide(
    actor: Principal,
    targetType: ModerationTargetType,
    targetId: string,
    reason?: string,
  ): Promise<void> {
    const target = await this.requireModerator(actor, targetType, targetId);
    if (target.hiddenAt != null) throw new InvalidModerationTransitionError('Already hidden');
    await this.apply(actor, target, 'hide', reason, { hiddenAt: this.clock.now() });
  }

  async remove(
    actor: Principal,
    targetType: ModerationTargetType,
    targetId: string,
    reason?: string,
  ): Promise<void> {
    const target = await this.requireModerator(actor, targetType, targetId);
    if (target.removedAt != null) throw new InvalidModerationTransitionError('Already removed');
    await this.apply(actor, target, 'remove', reason, { removedAt: this.clock.now() });
  }

  async restore(
    actor: Principal,
    targetType: ModerationTargetType,
    targetId: string,
    reason?: string,
  ): Promise<void> {
    const target = await this.requireModerator(actor, targetType, targetId);
    if (target.hiddenAt == null && target.removedAt == null)
      throw new InvalidModerationTransitionError('Item is not hidden or removed');
    await this.apply(actor, target, 'restore', reason, { hiddenAt: null, removedAt: null });
  }

  private async apply(
    actor: Principal,
    target: ModerationTarget,
    action: ModerationActionKind,
    reason: string | undefined,
    targetState: { hiddenAt?: Date | null; removedAt?: Date | null },
  ): Promise<void> {
    const now = this.clock.now();
    // INV-7: the state flag + append-only action are written together; `body` is never cleared.
    await this.mod.record({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      moderatorId: actor.accountId,
      targetType: target.targetType,
      targetId: target.targetId,
      action,
      reason: reason ?? null,
      createdAt: now,
      targetState,
    });
    await this.audit.record({
      action: `discussion.moderation.${action}`,
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: target.targetType,
      resourceId: target.targetId,
      ...(reason !== undefined ? { metadata: { reason } } : {}),
      occurredAt: now,
    });
  }

  /** Any member reports a post/DM; deduped per (reporter, target) — a repeat is a no-op (INV-9). */
  async report(
    actor: Principal,
    targetType: ModerationTargetType,
    targetId: string,
    reason: string,
  ): Promise<{ id: string; status: string }> {
    const target = await this.mod.findTarget(actor.tenantId, targetType, targetId);
    if (!target) throw new NotFoundError('Target not found');
    const { row } = await this.reports.createOrGet({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      reporterId: actor.accountId,
      targetType,
      targetId,
      reason,
      createdAt: this.clock.now(),
    });
    return { id: row.id, status: row.status };
  }

  async listReports(
    actor: Principal,
    opts: { limit?: number; cursor?: string } = {},
  ): Promise<Page<ReportSummary>> {
    if (!atLeast(actor.role, 'org_admin')) throw new ForbiddenError('Not a moderator');
    const limit = clampLimit(opts.limit);
    const pos = decodeCursor(opts.cursor);
    const rows = await this.reports.listOpen(actor.tenantId, pos, limit + 1);
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({
        id: r.id,
        reporterId: r.reporterId,
        targetType: r.targetType,
        targetId: r.targetId,
        reason: r.reason,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
      })),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
          : null,
    };
  }

  async resolveReport(
    actor: Principal,
    reportId: string,
    outcome: 'resolved' | 'dismissed',
  ): Promise<void> {
    if (!atLeast(actor.role, 'org_admin')) throw new ForbiddenError('Not a moderator');
    const report = await this.reports.findById(actor.tenantId, reportId);
    if (!report) throw new NotFoundError('Report not found');
    if (report.status !== 'open') throw new ReportAlreadyResolvedError();
    await this.reports.resolve(actor.tenantId, reportId, outcome, actor.accountId);
    await this.audit.record({
      action: `discussion.report.${outcome}`,
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'abuse_report',
      resourceId: reportId,
      occurredAt: this.clock.now(),
    });
  }

  /** Resolve the target and assert moderator authority: instructor/org-admin for a post, org-admin for a DM. */
  private async requireModerator(
    actor: Principal,
    targetType: ModerationTargetType,
    targetId: string,
  ): Promise<ModerationTarget> {
    const target = await this.mod.findTarget(actor.tenantId, targetType, targetId);
    if (!target) throw new NotFoundError('Target not found');
    if (atLeast(actor.role, 'org_admin')) return target;
    // Non-admin: only the owning instructor of a post's course may moderate it; DMs are org-admin only.
    if (targetType === 'post' && target.courseOwnerId === actor.accountId) return target;
    throw new ForbiddenError('Not a moderator for this content');
  }
}
