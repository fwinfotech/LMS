import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import type { Organization, PrismaClient } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { IdentityEvents } from '../audit/identity-access-events.js';
import { AppException } from '../common/app.exception.js';
import {
  toMembershipView,
  type MembershipViewDto,
} from '../common/dto/views.dto.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import { TemplatesSeedService } from '../templates/templates.seed.js';
import { DomainRestrictionService } from './domain-restriction.service.js';
import type {
  DomainViewDto,
  OrganizationDto,
  OrganizationWithDomainsDto,
} from './dto/organizations.dto.js';

function toOrganizationDto(org: Organization): OrganizationDto {
  return {
    id: org.id,
    name: org.name,
    invitationValidityDays: org.invitationValidityDays,
    createdAt: org.createdAt.toISOString(),
  };
}

/**
 * T034/T082 — organizations: creation (creator becomes Owner — FR-007),
 * settings, and domain restrictions (FR-024..FR-026).
 */
@Injectable({ scope: Scope.REQUEST })
export class OrganizationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    private readonly domains: DomainRestrictionService,
    private readonly templatesSeed: TemplatesSeedService,
  ) {}

  // --- creation (NOT org-scoped — the org does not exist yet) -------------------

  async create(
    actor: RequestActor,
    name: string,
  ): Promise<{ organization: OrganizationDto; membership: MembershipViewDto }> {
    if (actor.account.emailVerifiedAt === null) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'EMAIL_NOT_VERIFIED',
        'Verify your email before creating an organization (FR-001)',
      );
    }
    if (actor.membership !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'ALREADY_IN_ORGANIZATION',
        'Your account already belongs to an organization — leave it first (FR-008)',
      );
    }

    const { organization, membership } = await this.prisma.$transaction(
      async (tx) => {
        const org = await tx.organization.create({
          data: { name, createdByAccountId: actor.accountId },
        });
        const member = await tx.membership.create({
          data: {
            organizationId: org.id,
            accountId: actor.accountId,
            role: 'OWNER',
          },
          include: { account: true },
        });
        await this.audit.record(
          IdentityEvents.orgCreated({
            accountId: actor.accountId,
            organizationId: org.id,
            name,
            correlationId: actor.correlationId,
          }),
          tx,
        );
        await this.audit.record(
          IdentityEvents.membershipRoleChanged({
            actorAccountId: actor.accountId,
            organizationId: org.id,
            membershipId: member.id,
            targetAccountId: actor.accountId,
            oldRole: 'NONE',
            newRole: 'OWNER',
            correlationId: actor.correlationId,
          }),
          tx,
        );
        return { organization: org, membership: member };
      },
    );

    // Feature 011 (T053/SC-014) — seed the MVP tele-therapy template for the new
    // org so the vertical template is available end-to-end (idempotent upsert; the
    // creator becomes the Owner attribution). Runs AFTER the org transaction commits
    // so a seed failure never rolls back org creation.
    await this.templatesSeed.ensureSeeded(organization.id, actor.accountId);

    return {
      organization: toOrganizationDto(organization),
      membership: toMembershipView(membership),
    };
  }

  // --- org-scoped reads/updates ---------------------------------------------------

  async get(): Promise<OrganizationWithDomainsDto> {
    const orgId = this.tenantPrisma.organizationId;
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
    });
    const domains = await this.domains.allowedDomains(
      this.tenantPrisma.tenant,
      orgId,
    );
    return { ...toOrganizationDto(org), domains };
  }

  async update(
    actor: RequestActor,
    patch: { name?: string; invitationValidityDays?: number },
  ): Promise<OrganizationDto> {
    const orgId = this.tenantPrisma.organizationId;
    const updated = await this.prisma.$transaction(async (tx) => {
      const before = await tx.organization.findUniqueOrThrow({
        where: { id: orgId },
      });
      const after = await tx.organization.update({
        where: { id: orgId },
        data: {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.invitationValidityDays !== undefined
            ? { invitationValidityDays: patch.invitationValidityDays }
            : {}),
        },
      });
      await this.audit.record(
        IdentityEvents.orgSettingsUpdated({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          oldValue: {
            name: before.name,
            invitationValidityDays: before.invitationValidityDays,
          },
          newValue: {
            name: after.name,
            invitationValidityDays: after.invitationValidityDays,
          },
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return after;
    });
    return toOrganizationDto(updated);
  }

  // --- domain restrictions (T082 — FR-024..FR-026) ----------------------------------

  async listDomains(): Promise<DomainViewDto[]> {
    const rows = await this.tenantPrisma.tenant.organizationDomain.findMany({
      orderBy: { domain: 'asc' },
    });
    return rows.map((row) => ({
      domain: row.domain,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async addDomain(actor: RequestActor, domain: string): Promise<DomainViewDto> {
    const orgId = this.tenantPrisma.organizationId;
    const normalized = domain.toLowerCase();

    const existing = await this.tenantPrisma.tenant.organizationDomain.findFirst(
      { where: { domain: normalized } },
    );
    if (existing !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'DOMAIN_ALREADY_LISTED',
        'This domain is already on the allowed list',
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const before = (
        await tx.organizationDomain.findMany({
          where: { organizationId: orgId },
          orderBy: { domain: 'asc' },
        })
      ).map((row) => row.domain);
      const row = await tx.organizationDomain.create({
        data: {
          organizationId: orgId,
          domain: normalized,
          createdByAccountId: actor.accountId,
        },
      });
      await this.audit.record(
        IdentityEvents.orgDomainAdded({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          domain: normalized,
          oldDomains: before,
          newDomains: [...before, normalized].sort(),
          correlationId: actor.correlationId,
        }),
        tx,
      );
      return row;
    });

    return { domain: created.domain, createdAt: created.createdAt.toISOString() };
  }

  async removeDomain(actor: RequestActor, domain: string): Promise<void> {
    const orgId = this.tenantPrisma.organizationId;
    const normalized = domain.toLowerCase();

    const existing = await this.tenantPrisma.tenant.organizationDomain.findFirst(
      { where: { domain: normalized } },
    );
    if (existing === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Domain is not on the allowed list',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const before = (
        await tx.organizationDomain.findMany({
          where: { organizationId: orgId },
          orderBy: { domain: 'asc' },
        })
      ).map((row) => row.domain);
      await tx.organizationDomain.delete({ where: { id: existing.id } });
      await this.audit.record(
        IdentityEvents.orgDomainRemoved({
          actorAccountId: actor.accountId,
          organizationId: orgId,
          domain: normalized,
          oldDomains: before,
          newDomains: before.filter((d) => d !== normalized),
          correlationId: actor.correlationId,
        }),
        tx,
      );
    });
  }
}
