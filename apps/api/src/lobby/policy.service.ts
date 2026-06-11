import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type {
  AutoAdmitRule,
  PreScreeningGrant,
  PrismaClient,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { LobbyEvents } from '../audit/lobby-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  AutoAdmitRuleDto,
  CreateAutoAdmitRuleDto,
  CreatePreScreeningGrantDto,
  PreScreeningGrantDto,
  UpdateAutoAdmitRuleDto,
} from './dto/policy.dto.js';

/**
 * T061/T082 — auto-admit rule CRUD + pre-screening grant CRUD over the
 * request-scoped TENANT client (Article VII). The fixed precedence
 * (lock > HOLD > ADMIT > default) lives in the engine, not as stored priority.
 * HOST own-meeting scope for meeting-level rules/grants is enforced here (R5).
 */
@Injectable({ scope: Scope.REQUEST })
export class PolicyService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
  ) {}

  // --- Auto-admit rules -----------------------------------------------------

  async createRule(
    actor: RequestActor,
    meetingId: string | null,
    dto: CreateAutoAdmitRuleDto,
  ): Promise<AutoAdmitRuleDto> {
    if (dto.matchRole === undefined && dto.matchInviteStatus === undefined) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'At least one of matchRole or matchInviteStatus is required',
      );
    }
    const lobbyRoomId = await this.resolveMeetingScope(actor, meetingId);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.autoAdmitRule.create({
        data: {
          organizationId: this.tenantPrisma.organizationId,
          meetingId,
          lobbyRoomId,
          matchRole: dto.matchRole ?? null,
          matchInviteStatus: dto.matchInviteStatus ?? null,
          outcome: dto.outcome,
          enabled: dto.enabled ?? true,
          createdByAccountId: actor.accountId,
        },
      });
      await this.audit.record(
        LobbyEvents.policyUpdated({
          organizationId: created.organizationId,
          actorAccountId: actor.accountId,
          ruleId: created.id,
          newValue: ruleSnapshot(created),
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return created;
    });
    return toAutoAdmitRuleDto(row);
  }

  async listRules(
    actor: RequestActor,
    meetingId: string | null,
  ): Promise<AutoAdmitRuleDto[]> {
    if (meetingId !== null) await this.assertMeetingVisible(actor, meetingId);
    const rows = await this.tenantPrisma.tenant.autoAdmitRule.findMany({
      where:
        meetingId !== null
          ? { OR: [{ meetingId: null }, { meetingId }] }
          : { meetingId: null },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toAutoAdmitRuleDto);
  }

  async updateRule(
    actor: RequestActor,
    meetingId: string | null,
    ruleId: string,
    dto: UpdateAutoAdmitRuleDto,
  ): Promise<AutoAdmitRuleDto> {
    const existing = await this.requireRule(actor, meetingId, ruleId);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.autoAdmitRule.update({
        where: { id: ruleId },
        data: {
          ...(dto.matchRole !== undefined ? { matchRole: dto.matchRole } : {}),
          ...(dto.matchInviteStatus !== undefined
            ? { matchInviteStatus: dto.matchInviteStatus }
            : {}),
          ...(dto.outcome !== undefined ? { outcome: dto.outcome } : {}),
          ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        },
      });
      await this.audit.record(
        LobbyEvents.policyUpdated({
          organizationId: updated.organizationId,
          actorAccountId: actor.accountId,
          ruleId,
          oldValue: ruleSnapshot(existing),
          newValue: ruleSnapshot(updated),
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return updated;
    });
    return toAutoAdmitRuleDto(row);
  }

  async deleteRule(
    actor: RequestActor,
    meetingId: string | null,
    ruleId: string,
  ): Promise<void> {
    const existing = await this.requireRule(actor, meetingId, ruleId);
    await this.prisma.$transaction(async (tx) => {
      await tx.autoAdmitRule.delete({ where: { id: ruleId } });
      await this.audit.record(
        LobbyEvents.policyUpdated({
          organizationId: existing.organizationId,
          actorAccountId: actor.accountId,
          ruleId,
          oldValue: ruleSnapshot(existing),
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }

  // --- Pre-screening grants -------------------------------------------------

  async grant(
    actor: RequestActor,
    meetingId: string,
    dto: CreatePreScreeningGrantDto,
  ): Promise<PreScreeningGrantDto> {
    await this.assertMeetingVisible(actor, meetingId);
    await this.assertOwnMeetingScope(actor, meetingId);

    // The assistant must be an ACTIVE member of the org (else 400).
    const membership = await this.prisma.membership.findFirst({
      where: {
        organizationId: this.tenantPrisma.organizationId,
        accountId: dto.assistantAccountId,
        status: 'ACTIVE',
      },
    });
    if (membership === null) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'The assistant must be an active member of the organization',
      );
    }

    // One live grant per (meeting, assistant) — a live duplicate is a 409.
    const existing = await this.tenantPrisma.tenant.preScreeningGrant.findFirst({
      where: { meetingId, assistantAccountId: dto.assistantAccountId },
    });
    if (existing !== null && existing.revokedAt === null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_LOBBY_STATE',
        'A live pre-screening grant already exists for this assistant',
      );
    }

    const lobbyRoom = await this.tenantPrisma.tenant.lobbyRoom.findFirst({
      where: { meetingId },
      select: { id: true },
    });
    const row = await this.prisma.$transaction(async (tx) => {
      // A previously-revoked grant row blocks a second insert (the @@unique).
      const created =
        existing !== null
          ? await tx.preScreeningGrant.update({
              where: { id: existing.id },
              data: {
                revokedAt: null,
                grantedByAccountId: actor.accountId,
                ...(lobbyRoom !== null ? { lobbyRoomId: lobbyRoom.id } : {}),
              },
            })
          : await tx.preScreeningGrant.create({
              data: {
                organizationId: this.tenantPrisma.organizationId,
                meetingId,
                lobbyRoomId: lobbyRoom?.id ?? null,
                assistantAccountId: dto.assistantAccountId,
                grantedByAccountId: actor.accountId,
              },
            });
      await this.audit.record(
        LobbyEvents.prescreenGranted({
          organizationId: created.organizationId,
          actorAccountId: actor.accountId,
          grantId: created.id,
          assistantAccountId: dto.assistantAccountId,
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return created;
    });
    return toGrantDto(row);
  }

  async listGrants(
    actor: RequestActor,
    meetingId: string,
  ): Promise<PreScreeningGrantDto[]> {
    await this.assertMeetingVisible(actor, meetingId);
    const rows = await this.tenantPrisma.tenant.preScreeningGrant.findMany({
      where: { meetingId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toGrantDto);
  }

  async revokeGrant(
    actor: RequestActor,
    meetingId: string,
    grantId: string,
  ): Promise<void> {
    await this.assertOwnMeetingScope(actor, meetingId);
    const row = await this.tenantPrisma.tenant.preScreeningGrant.findFirst({
      where: { id: grantId, meetingId },
    });
    if (row === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    await this.prisma.$transaction(async (tx) => {
      if (row.revokedAt === null) {
        await tx.preScreeningGrant.update({
          where: { id: grantId },
          data: { revokedAt: new Date() },
        });
      }
      await this.audit.record(
        LobbyEvents.prescreenRevoked({
          organizationId: row.organizationId,
          actorAccountId: actor.accountId,
          grantId,
          assistantAccountId: row.assistantAccountId,
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }

  /** Read helper used by the admission service to gate assistant actions. */
  async isPrescreeningGranted(
    organizationId: string,
    meetingId: string,
    assistantAccountId: string,
  ): Promise<boolean> {
    const grant = await this.prisma.preScreeningGrant.findFirst({
      where: {
        organizationId,
        meetingId,
        assistantAccountId,
        revokedAt: null,
      },
      select: { id: true },
    });
    return grant !== null;
  }

  // --- internals ------------------------------------------------------------

  private async resolveMeetingScope(
    actor: RequestActor,
    meetingId: string | null,
  ): Promise<string | null> {
    if (meetingId === null) {
      // Org-wide rule — only OWNER/ADMIN (HOST has no org-wide authority here).
      const role = actor.membership?.role;
      if (role !== 'OWNER' && role !== 'ADMIN') {
        throw new AppException(
          HttpStatus.FORBIDDEN,
          'PERMISSION_DENIED',
          'Only owners/admins manage org-wide auto-admit rules',
        );
      }
      return null;
    }
    await this.assertMeetingVisible(actor, meetingId);
    await this.assertOwnMeetingScope(actor, meetingId);
    const room = await this.tenantPrisma.tenant.lobbyRoom.findFirst({
      where: { meetingId },
      select: { id: true },
    });
    return room?.id ?? null;
  }

  private async requireRule(
    actor: RequestActor,
    meetingId: string | null,
    ruleId: string,
  ): Promise<AutoAdmitRule> {
    const rule = await this.tenantPrisma.tenant.autoAdmitRule.findFirst({
      where: { id: ruleId, ...(meetingId !== null ? { meetingId } : {}) },
    });
    if (rule === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    if (rule.meetingId !== null) {
      await this.assertOwnMeetingScope(actor, rule.meetingId);
    } else {
      const role = actor.membership?.role;
      if (role !== 'OWNER' && role !== 'ADMIN') {
        throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
      }
    }
    return rule;
  }

  private async assertMeetingVisible(
    actor: RequestActor,
    meetingId: string,
  ): Promise<void> {
    const meeting = await this.tenantPrisma.tenant.meeting.findFirst({
      where: { id: meetingId },
      select: { id: true, hostAccountId: true },
    });
    if (meeting === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
    if (
      actor.membership?.role === 'HOST' &&
      meeting.hostAccountId !== actor.accountId
    ) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
    }
  }

  private async assertOwnMeetingScope(
    actor: RequestActor,
    meetingId: string,
  ): Promise<void> {
    const role = actor.membership?.role;
    if (role === 'OWNER' || role === 'ADMIN') return;
    if (role === 'HOST') {
      const meeting = await this.tenantPrisma.tenant.meeting.findFirst({
        where: { id: meetingId, hostAccountId: actor.accountId },
        select: { id: true },
      });
      if (meeting === null) {
        throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
      }
    }
  }
}

function ruleSnapshot(rule: AutoAdmitRule): Record<string, unknown> {
  return {
    meetingId: rule.meetingId,
    matchRole: rule.matchRole,
    matchInviteStatus: rule.matchInviteStatus,
    outcome: rule.outcome,
    enabled: rule.enabled,
  };
}

function toAutoAdmitRuleDto(rule: AutoAdmitRule): AutoAdmitRuleDto {
  return {
    id: rule.id,
    scope: rule.meetingId === null ? 'ORG' : 'MEETING',
    meetingId: rule.meetingId,
    matchRole: rule.matchRole,
    matchInviteStatus: rule.matchInviteStatus,
    outcome: rule.outcome,
    enabled: rule.enabled,
    createdAt: rule.createdAt.toISOString(),
  };
}

function toGrantDto(grant: PreScreeningGrant): PreScreeningGrantDto {
  return {
    id: grant.id,
    meetingId: grant.meetingId,
    assistantAccountId: grant.assistantAccountId,
    grantedByAccountId: grant.grantedByAccountId,
    createdAt: grant.createdAt.toISOString(),
    revokedAt: grant.revokedAt !== null ? grant.revokedAt.toISOString() : null,
  };
}
