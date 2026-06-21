import { Inject, Injectable } from '@nestjs/common';
import type { OrgMeetingDefaults, Prisma, PrismaClient } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { AdminEvents } from './admin-events.js';
import type { OrgMeetingDefaultsDto, UpdateOrgMeetingDefaultsDto } from './dto/org-defaults.dto.js';
import { envBackedOrgDefaults } from './org-defaults.port.js';

/**
 * T018 — the OrgMeetingDefaults read/upsert service (US1; FR-001…FR-006/FR-028). The
 * request-scoped GET/PUT controller surface (the ORG_DEFAULTS_PORT resolver binding is
 * the singleton OrgRowDefaultsAdapter instead, so 011's resolver stays singleton).
 *
 * `get()` reads the row through the tenant client and returns the env baseline
 * (`source: 'DEFAULT'`) when absent or the saved row (`source: 'ORG'`). `update(dto,
 * actorAccountId)` upserts the row (create-on-first-save; last validated write wins,
 * FR-031), computes the changed-field old/new, and emits `admin.org_defaults.updated`
 * through the AuditRecorder IN THE SAME TRANSACTION (a failed audit rolls back the
 * upsert — no unaudited path, FR-028).
 */
@Injectable()
export class OrgDefaultsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  /** GET — the saved row or the safe env baseline. */
  async get(): Promise<OrgMeetingDefaultsDto> {
    const row = await this.tenantPrisma.tenant.orgMeetingDefaults.findUnique({
      where: { organizationId: this.tenantPrisma.organizationId },
    });
    return row === null ? this.baselineDto() : this.toDto(row, 'ORG');
  }

  /** PUT — upsert + audit in one transaction. Last validated write wins (FR-031). */
  async update(
    dto: UpdateOrgMeetingDefaultsDto,
    actorAccountId: string,
  ): Promise<OrgMeetingDefaultsDto> {
    // The org id is the guard-validated tenant id; the upsert is keyed by it so the
    // raw-client transaction (the 001 organizations.service pattern — the tenant
    // client's extended $transaction tx is not assignable to the recorder's PrismaLike)
    // stays org-scoped by construction.
    const orgId = this.tenantPrisma.organizationId;
    const cid = correlationId();

    const saved = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.orgMeetingDefaults.findUnique({
        where: { organizationId: orgId },
      });

      const data = {
        admissionPolicy: dto.admissionPolicy,
        recordingDefault: dto.recordingDefault,
        layoutMode: dto.layoutMode,
        chatEnabled: dto.chatEnabled,
        screenSharePolicy: dto.screenSharePolicy,
        reminderOffsetsMinutes: dto.reminderOffsetsMinutes,
        updatedByAccountId: actorAccountId,
      };

      const row = await tx.orgMeetingDefaults.upsert({
        where: { organizationId: orgId },
        create: { organizationId: orgId, ...data },
        update: data,
      });

      const { oldValue, newValue } = this.diff(existing, row);
      // Emit in the SAME transaction (no unaudited path; a failed audit rolls back).
      await this.audit.record(
        AdminEvents.orgDefaultsUpdated({
          organizationId: orgId,
          actorAccountId,
          correlationId: cid,
          oldValue,
          newValue,
        }),
        tx,
      );

      return row;
    });

    return this.toDto(saved, 'ORG');
  }

  private baselineDto(): OrgMeetingDefaultsDto {
    const base = envBackedOrgDefaults();
    return {
      admissionPolicy: base.admissionPolicy as 'WAITING_ROOM' | 'OPEN',
      recordingDefault: base.recordingDefault,
      layoutMode: base.layoutMode,
      chatEnabled: base.chatEnabled,
      screenSharePolicy: base.screenSharePolicy as 'HOST_ONLY' | 'EVERYONE',
      reminderOffsetsMinutes: base.reminderOffsetsMinutes ?? [],
      source: 'DEFAULT',
      updatedByAccountId: null,
      updatedAt: null,
    };
  }

  private toDto(row: OrgMeetingDefaults, source: 'DEFAULT' | 'ORG'): OrgMeetingDefaultsDto {
    return {
      admissionPolicy: row.admissionPolicy as 'WAITING_ROOM' | 'OPEN',
      recordingDefault: row.recordingDefault,
      layoutMode: row.layoutMode,
      chatEnabled: row.chatEnabled,
      screenSharePolicy: row.screenSharePolicy as 'HOST_ONLY' | 'EVERYONE',
      reminderOffsetsMinutes: row.reminderOffsetsMinutes,
      source,
      updatedByAccountId: row.updatedByAccountId,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** Changed fields only (the audit old/new — never the whole row). */
  private diff(
    before: OrgMeetingDefaults | null,
    after: OrgMeetingDefaults,
  ): { oldValue: Record<string, unknown> | null; newValue: Record<string, unknown> } {
    const fields: (keyof OrgMeetingDefaults)[] = [
      'admissionPolicy',
      'recordingDefault',
      'layoutMode',
      'chatEnabled',
      'screenSharePolicy',
      'reminderOffsetsMinutes',
    ];
    const oldValue: Record<string, unknown> = {};
    const newValue: Record<string, unknown> = {};
    for (const field of fields) {
      const a = serialize(after[field]);
      const b = before === null ? undefined : serialize(before[field]);
      if (before === null || JSON.stringify(a) !== JSON.stringify(b)) {
        if (before !== null) oldValue[field] = b;
        newValue[field] = a;
      }
    }
    return { oldValue: before === null ? null : oldValue, newValue };
  }
}

function serialize(value: OrgMeetingDefaults[keyof OrgMeetingDefaults]): unknown {
  if (value instanceof Date) return value.toISOString();
  // number[] / string / boolean ride through as-is.
  return value as Prisma.JsonValue;
}
