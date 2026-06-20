import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';

import type {
  AbuseReportRepository,
  ModerationRepository,
  ModerationTarget,
  ModerationTargetType,
  ReportRow,
} from '../../domain/ports';

const db = () => getClient('primary');

/**
 * 049 — moderation history. `record` appends an immutable `ModerationAction` and applies the target's
 * state change (hiddenAt/removedAt) in one tx; the original `body` is never touched (INV-7). `findTarget`
 * resolves a post (with its course owner, for instructor-moderator authority) or a direct message,
 * tenant-scoped, for authz + current state.
 */
@Injectable()
export class PrismaModerationRepository implements ModerationRepository {
  async findTarget(
    tenantId: string,
    targetType: ModerationTargetType,
    targetId: string,
  ): Promise<ModerationTarget | null> {
    if (targetType === 'post') {
      const post = await db().discussionPost.findFirst({
        where: { id: targetId, tenantId, deletedAt: null },
        include: { thread: { select: { courseId: true } } },
      });
      if (!post) return null;
      const course = await db().course.findFirst({
        where: { id: post.thread.courseId, tenantId },
        select: { ownerId: true },
      });
      return {
        targetType,
        targetId,
        courseOwnerId: course?.ownerId ?? null,
        hiddenAt: post.hiddenAt,
        removedAt: post.removedAt,
      };
    }
    const msg = await db().directMessage.findFirst({
      where: { id: targetId, tenantId, deletedAt: null },
    });
    if (!msg) return null;
    return {
      targetType,
      targetId,
      courseOwnerId: null, // DMs are org-admin-only; no course-owner authority path
      hiddenAt: null, // direct_message has no hidden state column — remove is the moderation action
      removedAt: msg.removedAt,
    };
  }

  async record(input: {
    id: string;
    tenantId: string;
    moderatorId: string;
    targetType: ModerationTargetType;
    targetId: string;
    action: 'hide' | 'remove' | 'restore';
    reason: string | null;
    createdAt: Date;
    targetState: { hiddenAt?: Date | null; removedAt?: Date | null };
  }): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.moderationAction.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          moderatorId: input.moderatorId,
          targetType: input.targetType,
          targetId: input.targetId,
          action: input.action,
          reason: input.reason,
          createdAt: input.createdAt,
        },
      });
      if (input.targetType === 'post') {
        await tx.discussionPost.updateMany({
          where: { id: input.targetId, tenantId: input.tenantId },
          data: input.targetState, // body retained; only hiddenAt/removedAt change (INV-7)
        });
      } else {
        // direct_message only tracks removedAt (hide maps to removedAt for DMs).
        const removedAt =
          input.action === 'restore'
            ? null
            : (input.targetState.removedAt ?? input.targetState.hiddenAt ?? input.createdAt);
        await tx.directMessage.updateMany({
          where: { id: input.targetId, tenantId: input.tenantId },
          data: { removedAt },
        });
      }
    });
  }
}

/** 049 — abuse reports: one per (reporter, target) with P2002-swallowed dedup (INV-9). */
@Injectable()
export class PrismaAbuseReportRepository implements AbuseReportRepository {
  async createOrGet(input: {
    id: string;
    tenantId: string;
    reporterId: string;
    targetType: ModerationTargetType;
    targetId: string;
    reason: string;
    createdAt: Date;
  }): Promise<{ row: ReportRow; created: boolean }> {
    try {
      const created = await db().abuseReport.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          reporterId: input.reporterId,
          targetType: input.targetType,
          targetId: input.targetId,
          reason: input.reason,
          createdAt: input.createdAt,
        },
      });
      return { row: this.toRow(created), created: true };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await db().abuseReport.findFirst({
          where: {
            tenantId: input.tenantId,
            reporterId: input.reporterId,
            targetType: input.targetType,
            targetId: input.targetId,
          },
        });
        if (existing) return { row: this.toRow(existing), created: false };
      }
      throw e;
    }
  }

  async findById(tenantId: string, reportId: string): Promise<ReportRow | null> {
    const r = await db().abuseReport.findFirst({ where: { id: reportId, tenantId } });
    return r ? this.toRow(r) : null;
  }

  async listOpen(
    tenantId: string,
    pos: { createdAt: string; id: string } | null,
    take: number,
  ): Promise<ReportRow[]> {
    const rows = await db().abuseReport.findMany({
      where: {
        tenantId,
        status: 'open',
        ...(pos
          ? {
              OR: [
                { createdAt: { gt: new Date(pos.createdAt) } },
                { createdAt: new Date(pos.createdAt), id: { gt: pos.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
    });
    return rows.map((r) => this.toRow(r));
  }

  async resolve(
    tenantId: string,
    reportId: string,
    outcome: 'resolved' | 'dismissed',
    resolvedById: string,
  ): Promise<void> {
    await db().abuseReport.updateMany({
      where: { id: reportId, tenantId, status: 'open' },
      data: { status: outcome, resolvedById },
    });
  }

  private toRow(r: {
    id: string;
    tenantId: string;
    reporterId: string;
    targetType: string;
    targetId: string;
    reason: string;
    status: string;
    createdAt: Date;
  }): ReportRow {
    return {
      id: r.id,
      tenantId: r.tenantId,
      reporterId: r.reporterId,
      targetType: r.targetType as ModerationTargetType,
      targetId: r.targetId,
      reason: r.reason,
      status: r.status,
      createdAt: r.createdAt,
    };
  }
}
