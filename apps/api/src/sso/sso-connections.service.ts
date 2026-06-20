import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  Prisma,
  type PrismaClient,
  type SsoConnection,
  type SsoGroupRoleMapping,
} from '@repo/database';
import { type OrgRole } from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { SsoScimEvents } from '../audit/sso-scim-events.js';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import {
  hashSecret,
  mintSecret,
} from '../integrations/credentials/credential-secret.js';
import { isJitMappableRole } from './role-mapper.js';
import type {
  CreateSsoConnectionDto,
  IssuedScimTokenDto,
  SetGroupMappingDto,
  SsoConnectionDetailDto,
  SsoConnectionDto,
  SsoGroupMappingDto,
  UpdateSsoConnectionDto,
} from './dto/sso.dto.js';

/**
 * T010/T011 (feature 032) — the SSO connection + group-mapping lifecycle service. CRUD +
 * SCIM-token mint (mintSecret/hashSecret reuse — the credential-secret precedent), every
 * write audited in the SAME transaction (FR-008). The boundDomain global-uniqueness among
 * ENABLED connections (the partial unique index) surfaces as 409 SSO_DOMAIN_ALREADY_BOUND.
 * OWNER is REJECTED as a default role / group-mapping target (Owner is human-only).
 */
@Injectable()
export class SsoConnectionsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  private assertNotOwner(role: OrgRole): void {
    if (!isJitMappableRole(role)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'OWNER is never a JIT/SSO target — Owner is human-only',
      );
    }
  }

  private toView(c: SsoConnection): SsoConnectionDto {
    const cfg = c.idpConfig as { issuer?: string; verificationKeyRef?: string };
    return {
      id: c.id,
      protocol: c.protocol,
      status: c.status,
      boundDomain: c.boundDomain,
      defaultRole: c.defaultRole as OrgRole,
      idpConfig: {
        issuer: cfg.issuer ?? '',
        verificationKeyRef: cfg.verificationKeyRef ?? '',
      },
      scimTokenIssued: c.scimSecretHash !== null,
      createdAt: c.createdAt.toISOString(),
    };
  }

  private toMappingView(m: SsoGroupRoleMapping): SsoGroupMappingDto {
    return { id: m.id, idpGroup: m.idpGroup, mappedRole: m.mappedRole as OrgRole };
  }

  async create(
    orgId: string,
    dto: CreateSsoConnectionDto,
    actor: RequestActor,
  ): Promise<SsoConnectionDto> {
    this.assertNotOwner(dto.defaultRole);
    const boundDomain = dto.boundDomain.toLowerCase();

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await this.tenantPrisma.tenant.ssoConnection.create({
          data: {
            organizationId: orgId,
            protocol: dto.protocol,
            boundDomain,
            defaultRole: dto.defaultRole,
            idpConfig: {
              issuer: dto.idpConfig.issuer,
              verificationKeyRef: dto.idpConfig.verificationKeyRef,
            },
            createdByAccountId: actor.accountId,
          },
        });
        await this.audit.record(
          SsoScimEvents.connectionCreated({
            organizationId: orgId,
            actorAccountId: actor.accountId,
            correlationId: actor.correlationId,
            connectionId: row.id,
            protocol: row.protocol,
            boundDomain: row.boundDomain,
            defaultRole: row.defaultRole as OrgRole,
          }),
          tx,
        );
        return row;
      });
      return this.toView(created);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'SSO_DOMAIN_ALREADY_BOUND',
          'Another ENABLED SSO connection already owns this domain',
        );
      }
      throw error;
    }
  }

  async list(orgId: string): Promise<SsoConnectionDto[]> {
    void orgId; // the tenant client already scopes
    const rows = await this.tenantPrisma.tenant.ssoConnection.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((r) => this.toView(r));
  }

  private async loadOwned(id: string): Promise<SsoConnection> {
    const row = await this.tenantPrisma.tenant.ssoConnection.findUnique({
      where: { id },
    });
    if (row === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'SSO connection not found');
    }
    return row;
  }

  async get(orgId: string, id: string): Promise<SsoConnectionDetailDto> {
    void orgId;
    const conn = await this.loadOwned(id);
    const mappings = await this.tenantPrisma.tenant.ssoGroupRoleMapping.findMany({
      where: { ssoConnectionId: id },
      orderBy: [{ idpGroup: 'asc' }],
    });
    return { ...this.toView(conn), groupMappings: mappings.map((m) => this.toMappingView(m)) };
  }

  async update(
    orgId: string,
    id: string,
    dto: UpdateSsoConnectionDto,
    actor: RequestActor,
  ): Promise<SsoConnectionDto> {
    const existing = await this.loadOwned(id);
    if (dto.defaultRole !== undefined) this.assertNotOwner(dto.defaultRole);

    const data: Prisma.SsoConnectionUpdateInput = {};
    const oldValue: Record<string, unknown> = {};
    const newValue: Record<string, unknown> = {};
    if (dto.defaultRole !== undefined && dto.defaultRole !== existing.defaultRole) {
      data.defaultRole = dto.defaultRole;
      oldValue['defaultRole'] = existing.defaultRole;
      newValue['defaultRole'] = dto.defaultRole;
    }
    if (dto.idpConfig !== undefined) {
      data.idpConfig = {
        issuer: dto.idpConfig.issuer,
        verificationKeyRef: dto.idpConfig.verificationKeyRef,
      };
      newValue['idpConfig'] = { issuer: dto.idpConfig.issuer };
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await this.tenantPrisma.tenant.ssoConnection.update({
        where: { id },
        data,
      });
      await this.audit.record(
        SsoScimEvents.connectionUpdated({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          connectionId: id,
          oldValue,
          newValue,
        }),
        tx,
      );
      return row;
    });
    return this.toView(updated);
  }

  async disable(orgId: string, id: string, actor: RequestActor): Promise<SsoConnectionDto> {
    const existing = await this.loadOwned(id);
    if (existing.status === 'DISABLED') return this.toView(existing); // idempotent

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await this.tenantPrisma.tenant.ssoConnection.update({
        where: { id },
        data: { status: 'DISABLED' },
      });
      await this.audit.record(
        SsoScimEvents.connectionDisabled({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          connectionId: id,
        }),
        tx,
      );
      return row;
    });
    return this.toView(updated);
  }

  /** Issue (or rotate) the per-connection SCIM bearer — shown ONCE; only the hash is stored. */
  async issueScimToken(
    orgId: string,
    id: string,
    actor: RequestActor,
  ): Promise<IssuedScimTokenDto> {
    await this.loadOwned(id);
    const { keyId, presented } = mintSecret();
    const secretHash = hashSecret(presented);

    await this.prisma.$transaction(async (tx) => {
      await this.tenantPrisma.tenant.ssoConnection.update({
        where: { id },
        data: { scimKeyId: keyId, scimSecretHash: secretHash },
      });
      await this.audit.record(
        SsoScimEvents.connectionUpdated({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          connectionId: id,
          oldValue: {},
          newValue: { scimTokenIssued: true },
        }),
        tx,
      );
    });

    return { connectionId: id, token: presented, scimBaseUrl: '/scim/v2' };
  }

  // --- group→role mappings (T011) --------------------------------------------

  async setGroupMapping(
    orgId: string,
    id: string,
    dto: SetGroupMappingDto,
    actor: RequestActor,
  ): Promise<SsoGroupMappingDto> {
    await this.loadOwned(id);
    this.assertNotOwner(dto.mappedRole); // belt-and-suspenders: OWNER rejected at write time

    const saved = await this.prisma.$transaction(async (tx) => {
      // Idempotent on (connection, idpGroup): re-set updates the mapped role.
      const row = await this.tenantPrisma.tenant.ssoGroupRoleMapping.upsert({
        where: { ssoConnectionId_idpGroup: { ssoConnectionId: id, idpGroup: dto.idpGroup } },
        create: {
          organizationId: orgId,
          ssoConnectionId: id,
          idpGroup: dto.idpGroup,
          mappedRole: dto.mappedRole,
        },
        update: { mappedRole: dto.mappedRole },
      });
      await this.audit.record(
        SsoScimEvents.groupMappingSet({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          connectionId: id,
          idpGroup: dto.idpGroup,
          mappedRole: dto.mappedRole,
        }),
        tx,
      );
      return row;
    });
    return this.toMappingView(saved);
  }

  async deleteGroupMapping(
    orgId: string,
    id: string,
    idpGroup: string,
    actor: RequestActor,
  ): Promise<void> {
    await this.loadOwned(id);
    const existing = await this.tenantPrisma.tenant.ssoGroupRoleMapping.findUnique({
      where: { ssoConnectionId_idpGroup: { ssoConnectionId: id, idpGroup } },
    });
    if (existing === null) return; // idempotent

    await this.prisma.$transaction(async (tx) => {
      await this.tenantPrisma.tenant.ssoGroupRoleMapping.delete({
        where: { ssoConnectionId_idpGroup: { ssoConnectionId: id, idpGroup } },
      });
      await this.audit.record(
        SsoScimEvents.groupMappingSet({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          connectionId: id,
          idpGroup,
          mappedRole: null,
          deleted: true,
        }),
        tx,
      );
    });
  }
}
