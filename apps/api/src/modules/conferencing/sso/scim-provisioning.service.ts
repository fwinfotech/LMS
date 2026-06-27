import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { correlationId, type OrgRole } from '@repo/conferencing-domain';
import { Prisma, type PrismaClient, type ScimUser, type SsoConnection } from '@repo/database';

import { AuditRecorder } from '../audit/audit-recorder.service';
import { SsoScimEvents } from '../audit/sso-scim-events';
import { SessionService } from '../auth/session.service';
import { AppException } from '../common/app.exception';
import { PRISMA } from '../database/database.module';
import { ConferencingAccountLinker } from '../identity/conferencing-account-linker';
import {
  activeFromPatch,
  emailFromScimUser,
  type ScimPatchPayload,
  type ScimUserPayload,
} from './dto/scim.dto';
import { mapGroupsToRole } from './role-mapper';

/**
 * T014 (feature 032) — the SCIM 2.0 provisioning service (US2/US5; FR-005/FR-006). All
 * writes use the RAW @Inject(PRISMA) client scoped by the RESOLVED-connection's org (the
 * controller passes the ScimAuthService-resolved connection — NEVER TenantPrismaService,
 * the request-scope trap on a @Public route, and NEVER a client-asserted org).
 *
 *   - provision (POST/PUT): idempotent on (connection, externalId) — a re-POST returns the
 *     existing user, no duplicate membership (P2002 caught). A create binds an Account +
 *     Membership at the connection's defaultRole FLOOR (SCIM carries no group claim — the
 *     mapped role is governed by SSO login; SCIM only manages lifecycle/state).
 *   - deprovision (active=false / DELETE): in ONE transaction set active=false AND REVOKE the
 *     Membership AND revokeAllForAccount('membership_revoked') — the immediate-revoke invariant
 *     (the memberships.revoke precedent) so a live access token is rejected next request.
 */
@Injectable()
export class ScimProvisioningService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly sessions: SessionService,
    private readonly audit: AuditRecorder,
    private readonly linker: ConferencingAccountLinker,
  ) {}

  private toScimView(u: ScimUser): Record<string, unknown> {
    return {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      id: u.id,
      externalId: u.externalId,
      active: u.active,
      meta: { resourceType: 'User' },
    };
  }

  private requireExternalId(payload: ScimUserPayload): string {
    const externalId = payload.externalId ?? payload.userName;
    if (externalId.length === 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'SCIM_VALIDATION_FAILED',
        'externalId (or userName) is required',
      );
    }
    return externalId;
  }

  /** POST /Users — provision (idempotent on externalId). */
  async provision(
    connection: SsoConnection,
    payload: ScimUserPayload,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const cid = correlationId();
    const externalId = this.requireExternalId(payload);
    const email = emailFromScimUser(payload);
    if (email === null) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'SCIM_VALIDATION_FAILED',
        'A valid primary email or userName is required',
      );
    }

    // Idempotency: an existing (connection, externalId) returns the existing record (200).
    const existing = await this.prisma.scimUser.findUnique({
      where: {
        ssoConnectionId_externalId: {
          ssoConnectionId: connection.id,
          externalId,
        },
      },
    });
    if (existing !== null) {
      return { status: 200, body: this.toScimView(existing) };
    }

    const defaultRole = connection.defaultRole as OrgRole;
    const mappedRole = mapGroupsToRole({
      assertedGroups: [],
      groupMappings: [],
      defaultRole,
    });

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Find-or-create the Account (the IdP/HR vouches the org-bound email).
        let account = await tx.vmAccount.findUnique({ where: { email } });
        if (account === null) {
          account = await tx.vmAccount.create({
            data: {
              email,
              displayName: payload.displayName ?? email,
              passwordHash: 'sso-no-password',
              emailVerifiedAt: new Date(),
            },
          });
        }
        // Find-or-create the Membership at the floor role (SCIM manages state, not role-from-group).
        let membership = await tx.membership.findFirst({
          where: { accountId: account.id, organizationId: connection.organizationId },
        });
        if (membership === null) {
          membership = await tx.membership.create({
            data: {
              organizationId: connection.organizationId,
              accountId: account.id,
              role: mappedRole,
              status: 'ACTIVE',
            },
          });
        } else if (membership.status !== 'ACTIVE') {
          membership = await tx.membership.update({
            where: { id: membership.id },
            data: { status: 'ACTIVE', revokedAt: null },
          });
        }
        const scimUser = await tx.scimUser.create({
          data: {
            organizationId: connection.organizationId,
            ssoConnectionId: connection.id,
            externalId,
            accountId: account.id,
            membershipId: membership.id,
            active: true,
          },
        });
        await this.audit.record(
          SsoScimEvents.scimUserProvisioned({
            organizationId: connection.organizationId,
            correlationId: cid,
            connectionId: connection.id,
            scimUserId: scimUser.id,
            externalId,
          }),
          tx,
        );
        return scimUser;
      });
      // 091: ensure a same-tenant canonical LMS account + link for the provisioned account (best-effort).
      if (created.accountId !== null) {
        await this.linker.link({ email, accountId: created.accountId, organizationId: connection.organizationId });
      }
      return { status: 201, body: this.toScimView(created) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // A concurrent create won the race — return the existing record (idempotent).
        const row = await this.prisma.scimUser.findUnique({
          where: {
            ssoConnectionId_externalId: {
              ssoConnectionId: connection.id,
              externalId,
            },
          },
        });
        if (row !== null) return { status: 200, body: this.toScimView(row) };
      }
      throw error;
    }
  }

  private async loadUser(connection: SsoConnection, scimUserId: string): Promise<ScimUser> {
    const row = await this.prisma.scimUser.findFirst({
      where: { id: scimUserId, ssoConnectionId: connection.id },
    });
    if (row === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'SCIM_USER_NOT_FOUND', 'User not found');
    }
    return row;
  }

  /** PATCH /Users/:id — apply `active`. active=false ⇒ deprovision (immediate revoke). */
  async patch(
    connection: SsoConnection,
    scimUserId: string,
    patch: ScimPatchPayload,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const user = await this.loadUser(connection, scimUserId);
    const active = activeFromPatch(patch);
    if (active === false) {
      const updated = await this.deprovision(connection, user);
      return { status: 200, body: this.toScimView(updated) };
    }
    if (active === true && !user.active) {
      // Re-activation: flip the flag (membership re-activation is an SSO-login concern).
      const cid = correlationId();
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.scimUser.update({ where: { id: user.id }, data: { active: true } });
        await this.audit.record(
          SsoScimEvents.scimUserUpdated({
            organizationId: connection.organizationId,
            correlationId: cid,
            scimUserId: user.id,
            externalId: user.externalId,
            oldValue: { active: false },
            newValue: { active: true },
          }),
          tx,
        );
        return row;
      });
      return { status: 200, body: this.toScimView(updated) };
    }
    // No-op PATCH (nothing actionable) — return the current view (idempotent).
    return { status: 200, body: this.toScimView(user) };
  }

  /** PUT /Users/:id — replace; active=false ⇒ deprovision. */
  async replace(
    connection: SsoConnection,
    scimUserId: string,
    payload: ScimUserPayload,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const user = await this.loadUser(connection, scimUserId);
    if (payload.active === false) {
      const updated = await this.deprovision(connection, user);
      return { status: 200, body: this.toScimView(updated) };
    }
    return { status: 200, body: this.toScimView(user) };
  }

  /** DELETE /Users/:id — deprovision (immediate revoke). */
  async delete(connection: SsoConnection, scimUserId: string): Promise<void> {
    const user = await this.loadUser(connection, scimUserId);
    await this.deprovision(connection, user);
  }

  /**
   * The structural deprovision (FR-006): in ONE transaction set active=false AND REVOKE the
   * Membership AND revokeAllForAccount('membership_revoked') — the immediate-revoke invariant.
   * Idempotent: a re-deprovision is a benign no-op (already inactive).
   */
  private async deprovision(connection: SsoConnection, user: ScimUser): Promise<ScimUser> {
    const cid = correlationId();
    return this.prisma.$transaction(async (tx) => {
      let membershipRevoked = false;
      let sessionsRevoked = 0;

      if (user.accountId !== null) {
        const membership =
          user.membershipId !== null
            ? await tx.membership.findUnique({ where: { id: user.membershipId } })
            : await tx.membership.findFirst({
                where: {
                  accountId: user.accountId,
                  organizationId: connection.organizationId,
                  status: 'ACTIVE',
                },
              });
        if (membership !== null && membership.status === 'ACTIVE') {
          await tx.membership.update({
            where: { id: membership.id },
            data: { status: 'REVOKED', revokedAt: new Date() },
          });
          membershipRevoked = true;
        }
        // ALL of the user's sessions end in the SAME transaction (the live token dies next request).
        sessionsRevoked = await this.sessions.revokeAllForAccount(
          user.accountId,
          'membership_revoked',
          cid,
          {},
          tx,
        );
      }

      const updated = await tx.scimUser.update({
        where: { id: user.id },
        data: { active: false },
      });
      await this.audit.record(
        SsoScimEvents.scimUserDeprovisioned({
          organizationId: connection.organizationId,
          correlationId: cid,
          scimUserId: user.id,
          externalId: user.externalId,
          membershipRevoked,
          sessionsRevoked,
        }),
        tx,
      );
      return updated;
    });
  }
}
