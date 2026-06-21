import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  LEAD_TIME_MAX_COUNT,
  LEAD_TIME_MAX_MINUTES,
  LEAD_TIME_MIN_MINUTES,
} from './builtin-templates.js';
import type {
  ReminderLeadTimeDto,
  UpdateReminderLeadTimeDto,
} from './dto/notification-lead-time.dto.js';
import { NotificationEvents } from './notification-events.js';

/**
 * T038 — the org reminder lead-time admin surface OVER the existing
 * OrgMeetingDefaults.reminderOffsetsMinutes column (R2 — one source of truth with
 * 002's schedule; NOT a new table). GET reads the column (+ the env vertical
 * default); PUT validates bounds/dedupe/count (else 422 INVALID_LEAD_TIME), writes
 * that SAME column, and audits `notification.lead_time_updated` in-tx (old/new
 * offsets). The due-instant computation stays 002's.
 *
 * V2 (deferred, FR-031/research R2): quiet hours (a do-not-disturb window shifting
 * non-urgent delivery; urgent event-driven alerts are never quiet-houred) + a
 * per-meeting/template lead-time override store (ReminderLeadTimeConfig) slot in
 * additively over this org-layer column without reshaping it.
 */
@Injectable()
export class NotificationLeadTimeService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
  ) {}

  async get(): Promise<ReminderLeadTimeDto> {
    const row = await this.tenantPrisma.tenant.orgMeetingDefaults.findUnique({
      where: { organizationId: this.tenantPrisma.organizationId },
    });
    const verticalDefault = [...this.env.reminderOffsetsMin];
    const hasOrg = row !== null && row.reminderOffsetsMinutes.length > 0;
    return {
      offsetsMinutes: hasOrg ? row.reminderOffsetsMinutes : verticalDefault,
      source: hasOrg ? 'ORG' : 'DEFAULT',
      verticalDefaultMinutes: verticalDefault,
      minMinutes: LEAD_TIME_MIN_MINUTES,
      maxMinutes: LEAD_TIME_MAX_MINUTES,
      maxCount: LEAD_TIME_MAX_COUNT,
    };
  }

  async update(
    dto: UpdateReminderLeadTimeDto,
    actorAccountId: string,
  ): Promise<ReminderLeadTimeDto> {
    const offsets = this.validate(dto.offsetsMinutes);
    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();

    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.orgMeetingDefaults.findUnique({
        where: { organizationId: orgId },
      });
      const oldOffsets = existing?.reminderOffsetsMinutes ?? [];
      await tx.orgMeetingDefaults.upsert({
        where: { organizationId: orgId },
        create: {
          organizationId: orgId,
          reminderOffsetsMinutes: offsets,
          updatedByAccountId: actorAccountId,
        },
        update: {
          reminderOffsetsMinutes: offsets,
          updatedByAccountId: actorAccountId,
        },
      });
      await this.audit.record(
        NotificationEvents.leadTimeUpdated({
          organizationId: orgId,
          actorAccountId,
          oldValue: { offsetsMinutes: oldOffsets },
          newValue: { offsetsMinutes: offsets },
          correlationId: cid,
        }),
        tx,
      );
    });

    return {
      offsetsMinutes: offsets,
      source: 'ORG',
      verticalDefaultMinutes: [...this.env.reminderOffsetsMin],
      minMinutes: LEAD_TIME_MIN_MINUTES,
      maxMinutes: LEAD_TIME_MAX_MINUTES,
      maxCount: LEAD_TIME_MAX_COUNT,
    };
  }

  /** Bounds + dedupe + count validation (else 422 INVALID_LEAD_TIME). Sorted desc. */
  private validate(offsets: readonly number[]): number[] {
    if (offsets.length > LEAD_TIME_MAX_COUNT) {
      throw this.invalid(`at most ${LEAD_TIME_MAX_COUNT} lead times`);
    }
    const deduped = new Set<number>();
    for (const offset of offsets) {
      if (
        !Number.isInteger(offset) ||
        offset < LEAD_TIME_MIN_MINUTES ||
        offset > LEAD_TIME_MAX_MINUTES
      ) {
        throw this.invalid(
          `each lead time must be an integer within ${LEAD_TIME_MIN_MINUTES}…${LEAD_TIME_MAX_MINUTES} minutes`,
        );
      }
      if (deduped.has(offset)) {
        throw this.invalid('lead times must be unique');
      }
      deduped.add(offset);
    }
    return [...deduped].sort((a, b) => b - a);
  }

  private invalid(message: string): AppException {
    return new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_LEAD_TIME', message);
  }
}
