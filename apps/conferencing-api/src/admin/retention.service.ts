import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type PrismaClient,
  RetentionDataClass,
  RetentionMode,
  type RetentionPolicy,
} from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AdminEvents } from './admin-events.js';
import {
  RETENTION_DATA_CLASSES,
  type RetentionDataClassValue,
  type RetentionItemDto,
  type RetentionListDto,
  type UpdateRetentionDto,
} from './dto/retention.dto.js';

/** Per-class bounds (a null max = no ceiling) + the safe-default value. */
export interface RetentionClassConfig {
  readonly minDays: number;
  readonly maxDays: number | null;
  /** The safe default when no org row exists. */
  readonly defaultMode: 'DAYS' | 'RETAIN';
  readonly defaultDays: number | null;
  /** Whether RETAIN is a valid mode for this class. */
  readonly retainAllowed: boolean;
}

/**
 * T026 — the per-data-class retention VALUE service (US4; FR-007…FR-011/FR-028).
 *
 * `list()` returns all five classes (a saved row → ORG, else the env safe default →
 * DEFAULT) plus the per-class bounds. `update(dataClass, dto, actor)` validates the
 * value against the class bounds (out of bounds → 400 RETENTION_OUT_OF_BOUNDS, nothing
 * saved), rejects RETAIN for classes that disallow it, upserts the (org, dataClass)
 * row (last validated write wins, FR-031), and emits `admin.retention.updated` through
 * the AuditRecorder IN THE SAME TRANSACTION (no unaudited path, FR-028).
 *
 * `classConfig()` is the single source of truth the GET and the five adapters share.
 */
@Injectable()
export class RetentionService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** The bounds + safe default for a data class (the one source of truth). */
  classConfig(dataClass: RetentionDataClassValue): RetentionClassConfig {
    switch (dataClass) {
      case 'CHAT':
        return {
          minDays: this.env.chatRetentionMinDays,
          maxDays: this.env.chatRetentionMaxDays,
          defaultMode: 'DAYS',
          defaultDays: this.env.chatRetentionDefaultDays,
          retainAllowed: false,
        };
      case 'RECORDING':
        return {
          minDays: this.env.recordingRetentionMinDays,
          maxDays: this.env.recordingRetentionMaxDays,
          defaultMode: 'DAYS',
          defaultDays: this.env.recordingRetentionDefaultDays,
          retainAllowed: false,
        };
      case 'FILE':
        return {
          minDays: this.env.fileRetentionMinDays,
          maxDays: this.env.fileRetentionMaxDays,
          defaultMode: 'DAYS',
          defaultDays: this.env.fileRetentionDefaultDays,
          retainAllowed: false,
        };
      case 'ATTENDANCE':
        return {
          minDays: this.env.attendanceRetentionMinDays,
          maxDays: this.env.attendanceRetentionMaxDays,
          defaultMode: 'DAYS',
          // Attendance is evidence — the safe default is never-due (null) when unset.
          defaultDays: null,
          retainAllowed: false,
        };
      case 'AUDIT_LOG':
        return {
          minDays: this.env.auditRetentionMinDays,
          maxDays: null, // no ceiling — RETAIN is valid (evidence of last resort)
          defaultMode: 'RETAIN',
          defaultDays: null,
          retainAllowed: true,
        };
      case 'NOTIFICATION_LOG':
        // Feature 016 — the delivery log is exactly-once ledger + compliance evidence.
        // Safe default: a configured window (NOTIFICATION_LOG_RETENTION_DEFAULT_DAYS) but
        // the actual sweep is a no-premature-deletion follow-up (the attendance precedent).
        return {
          minDays: 1,
          maxDays: null,
          defaultMode: 'DAYS',
          defaultDays: this.env.notificationLogRetentionDefaultDays,
          retainAllowed: true,
        };
    }
  }

  /** GET — all five classes (saved → ORG, else the safe default → DEFAULT) + bounds. */
  async list(): Promise<RetentionListDto> {
    const rows = await this.tenantPrisma.tenant.retentionPolicy.findMany({
      where: { organizationId: this.tenantPrisma.organizationId },
    });
    const byClass = new Map<string, RetentionPolicy>();
    for (const row of rows) byClass.set(row.dataClass, row);

    const items: RetentionItemDto[] = RETENTION_DATA_CLASSES.map((dataClass) => {
      const row = byClass.get(dataClass);
      return row !== undefined
        ? this.toItem(dataClass, row.mode, row.retentionDays, 'ORG')
        : this.defaultItem(dataClass);
    });
    return { items };
  }

  /** PUT — validate + upsert + audit in one transaction (FR-010/FR-028/FR-031). */
  async update(
    dataClass: RetentionDataClassValue,
    dto: UpdateRetentionDto,
    actorAccountId: string,
  ): Promise<RetentionItemDto> {
    const config = this.classConfig(dataClass);
    const { mode, retentionDays } = this.validate(dataClass, dto, config);

    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();

    const saved = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.retentionPolicy.findUnique({
        where: { organizationId_dataClass: { organizationId: orgId, dataClass } },
      });

      const data = {
        mode: mode as RetentionMode,
        retentionDays: retentionDays ?? null,
        updatedByAccountId: actorAccountId,
      };
      const row = await tx.retentionPolicy.upsert({
        where: { organizationId_dataClass: { organizationId: orgId, dataClass } },
        create: { organizationId: orgId, dataClass: dataClass as RetentionDataClass, ...data },
        update: data,
      });

      const oldValue =
        existing === null
          ? null
          : { dataClass, mode: existing.mode, retentionDays: existing.retentionDays };
      const newValue = { dataClass, mode: row.mode, retentionDays: row.retentionDays };

      await this.audit.record(
        AdminEvents.retentionUpdated({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          dataClass,
          oldValue,
          newValue,
        }),
        tx,
      );
      return row;
    });

    return this.toItem(dataClass, saved.mode, saved.retentionDays, 'ORG');
  }

  private validate(
    dataClass: RetentionDataClassValue,
    dto: UpdateRetentionDto,
    config: RetentionClassConfig,
  ): { mode: 'DAYS' | 'RETAIN'; retentionDays: number | null } {
    if (dto.mode === 'RETAIN') {
      if (!config.retainAllowed) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          `RETAIN is not allowed for ${dataClass}`,
        );
      }
      return { mode: 'RETAIN', retentionDays: null };
    }
    // mode === 'DAYS'
    const days = dto.retentionDays;
    if (days === undefined || days === null) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'retentionDays is required when mode is DAYS',
      );
    }
    if (days < config.minDays || (config.maxDays !== null && days > config.maxDays)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'RETENTION_OUT_OF_BOUNDS',
        `retentionDays for ${dataClass} must be within ${config.minDays}…${config.maxDays ?? '∞'}`,
        { details: { dataClass, minDays: config.minDays, maxDays: config.maxDays } },
      );
    }
    return { mode: 'DAYS', retentionDays: days };
  }

  private defaultItem(dataClass: RetentionDataClassValue): RetentionItemDto {
    const config = this.classConfig(dataClass);
    return this.toItem(dataClass, config.defaultMode, config.defaultDays, 'DEFAULT');
  }

  private toItem(
    dataClass: RetentionDataClassValue,
    mode: 'DAYS' | 'RETAIN',
    retentionDays: number | null,
    source: 'DEFAULT' | 'ORG',
  ): RetentionItemDto {
    const config = this.classConfig(dataClass);
    return {
      dataClass,
      mode,
      retentionDays,
      source,
      minDays: config.minDays,
      maxDays: config.maxDays,
    };
  }
}
