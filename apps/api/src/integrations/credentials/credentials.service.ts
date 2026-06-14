import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MachineCredential, PrismaClient } from '@repo/database';
import { type OrgRole } from '@repo/shared';
import { AuditRecorder } from '../../audit/audit-recorder.service.js';
import { AppException } from '../../common/app.exception.js';
import { buildPage, pageLimit, type Page } from '../../common/pagination.js';
import type { RequestActor } from '../../common/request-actor.js';
import { PRISMA } from '../../database/database.module.js';
import { TenantPrismaService } from '../../rbac/tenant-prisma.service.js';
import { IntegrationEvents } from '../integration-events.js';
import {
  assertScopeWithinBounds,
  hashSecret,
  mintSecret,
  ScopeBoundsError,
} from './credential-secret.js';
import type {
  CredentialItemDto,
  CredentialListDto,
  IssueCredentialDto,
  IssuedCredentialDto,
  ListCredentialsQueryDto,
  SetScopeDto,
} from '../dto/credentials.dto.js';

/**
 * T019 — the machine-credential lifecycle service (feature 019, US4). Issues /
 * lists / rotates / revokes / re-scopes credentials. The secret is argon2id-
 * hashed at rest (shown once, never re-readable, never logged); the scope-bounds
 * invariant rejects an over-scoped issue at creation (no escalation). Every write
 * emits an integration.* audit event in the SAME transaction (FR-024).
 */
@Injectable()
export class CredentialsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  private actorRole(actor: RequestActor): OrgRole {
    const role = actor.membership?.role;
    if (role === undefined) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        'NOT_IN_ORGANIZATION',
        'You are not a member of any organization',
      );
    }
    return role as OrgRole;
  }

  private toItem(c: MachineCredential): CredentialItemDto {
    return {
      id: c.id,
      keyId: c.keyId,
      kind: c.kind,
      label: c.label,
      mappedRole: c.mappedRole,
      permissionSubset: c.permissionSubset,
      status: c.status,
      lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
      expiresAt: c.expiresAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    };
  }

  async issue(
    orgId: string,
    dto: IssueCredentialDto,
    actor: RequestActor,
  ): Promise<IssuedCredentialDto> {
    const issuerRole = this.actorRole(actor);
    const subset = dto.permissionSubset ?? [];
    try {
      assertScopeWithinBounds(dto.mappedRole, subset, issuerRole);
    } catch (error) {
      if (error instanceof ScopeBoundsError) {
        throw new AppException(
          error.code === 'VALIDATION_FAILED'
            ? HttpStatus.BAD_REQUEST
            : HttpStatus.FORBIDDEN,
          error.code,
          error.message,
        );
      }
      throw error;
    }

    const { keyId, plaintext } = mintSecret();
    const secretHash = hashSecret(plaintext);
    const expiresAt = dto.expiresAt !== undefined ? new Date(dto.expiresAt) : null;

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await this.tenantPrisma.tenant.machineCredential.create({
        data: {
          organizationId: orgId,
          kind: dto.kind,
          label: dto.label,
          keyId,
          secretHash,
          mappedRole: dto.mappedRole,
          permissionSubset: subset,
          issuedByAccountId: actor.accountId,
          ...(expiresAt !== null ? { expiresAt } : {}),
        },
      });
      await this.audit.record(
        IntegrationEvents.credentialIssued({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          credentialId: row.id,
          newValue: {
            keyId: row.keyId,
            kind: row.kind,
            mappedRole: row.mappedRole,
            permissionSubset: row.permissionSubset,
          },
        }),
        tx,
      );
      return row;
    });

    return {
      id: created.id,
      keyId: created.keyId,
      kind: created.kind,
      label: created.label,
      mappedRole: created.mappedRole,
      permissionSubset: created.permissionSubset,
      status: created.status,
      secret: `${keyId}.${plaintext}`,
      expiresAt: created.expiresAt?.toISOString() ?? null,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async list(
    orgId: string,
    query: ListCredentialsQueryDto,
  ): Promise<CredentialListDto> {
    void orgId; // the tenant client already scopes to this org
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.machineCredential.findMany({
      where: query.status !== undefined ? { status: query.status } : {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    const page: Page<CredentialItemDto> = buildPage(rows, limit, (row) =>
      this.toItem(row),
    );
    return { items: page.items, nextCursor: page.nextCursor };
  }

  private async loadOwned(id: string): Promise<MachineCredential> {
    const row = await this.tenantPrisma.tenant.machineCredential.findUnique({
      where: { id },
    });
    if (row === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Credential not found');
    }
    return row;
  }

  async rotate(
    orgId: string,
    id: string,
    actor: RequestActor,
  ): Promise<IssuedCredentialDto> {
    const existing = await this.loadOwned(id);
    if (existing.status !== 'ACTIVE') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'INVALID_SUBSCRIPTION_STATE',
        'Only an ACTIVE credential can be rotated',
      );
    }
    const { keyId, plaintext } = mintSecret();
    const secretHash = hashSecret(plaintext);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.tenantPrisma.tenant.machineCredential.update({
        where: { id },
        data: { status: 'ROTATED', rotatedAt: new Date() },
      });
      const row = await this.tenantPrisma.tenant.machineCredential.create({
        data: {
          organizationId: orgId,
          kind: existing.kind,
          label: existing.label,
          keyId,
          secretHash,
          mappedRole: existing.mappedRole,
          permissionSubset: existing.permissionSubset,
          issuedByAccountId: actor.accountId,
          ...(existing.expiresAt !== null ? { expiresAt: existing.expiresAt } : {}),
        },
      });
      await this.audit.record(
        IntegrationEvents.credentialRotated({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          credentialId: row.id,
          newValue: { keyId: row.keyId, rotatedFrom: existing.id },
        }),
        tx,
      );
      return row;
    });

    return {
      id: created.id,
      keyId: created.keyId,
      kind: created.kind,
      label: created.label,
      mappedRole: created.mappedRole,
      permissionSubset: created.permissionSubset,
      status: created.status,
      secret: `${keyId}.${plaintext}`,
      expiresAt: created.expiresAt?.toISOString() ?? null,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async revoke(
    orgId: string,
    id: string,
    actor: RequestActor,
  ): Promise<CredentialItemDto> {
    const existing = await this.loadOwned(id);
    if (existing.status === 'REVOKED') {
      return this.toItem(existing); // idempotent re-revoke
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await this.tenantPrisma.tenant.machineCredential.update({
        where: { id },
        data: { status: 'REVOKED', revokedAt: new Date() },
      });
      await this.audit.record(
        IntegrationEvents.credentialRevoked({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          credentialId: row.id,
        }),
        tx,
      );
      return row;
    });
    return this.toItem(updated);
  }

  async setScope(
    orgId: string,
    id: string,
    dto: SetScopeDto,
    actor: RequestActor,
  ): Promise<CredentialItemDto> {
    const existing = await this.loadOwned(id);
    const issuerRole = this.actorRole(actor);
    const newRole = (dto.mappedRole ?? existing.mappedRole) as OrgRole;
    const newSubset = dto.permissionSubset ?? existing.permissionSubset;
    try {
      assertScopeWithinBounds(newRole, newSubset, issuerRole);
    } catch (error) {
      if (error instanceof ScopeBoundsError) {
        throw new AppException(
          error.code === 'VALIDATION_FAILED'
            ? HttpStatus.BAD_REQUEST
            : HttpStatus.FORBIDDEN,
          error.code,
          error.message,
        );
      }
      throw error;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await this.tenantPrisma.tenant.machineCredential.update({
        where: { id },
        data: { mappedRole: newRole, permissionSubset: newSubset },
      });
      await this.audit.record(
        IntegrationEvents.credentialScopeSet({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          credentialId: row.id,
          oldValue: {
            mappedRole: existing.mappedRole,
            permissionSubset: existing.permissionSubset,
          },
          newValue: { mappedRole: row.mappedRole, permissionSubset: row.permissionSubset },
        }),
        tx,
      );
      return row;
    });
    return this.toItem(updated);
  }
}
