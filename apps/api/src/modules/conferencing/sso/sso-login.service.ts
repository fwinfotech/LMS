import { createHash } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { correlationId, type OrgRole } from '@repo/conferencing-domain';
import type { Membership, PrismaClient } from '@repo/database';

import { AuditRecorder } from '../audit/audit-recorder.service';
import { SsoScimEvents } from '../audit/sso-scim-events';
import type { TokenPairResult } from '../auth/auth.service';
import { SessionService } from '../auth/session.service';
import { TokenService } from '../auth/token.service';
import { AppException } from '../common/app.exception';
import { toPublicAccount } from '../common/dto/views.dto';
import { API_ENV, type ApiEnv } from '../config/env';
import { PRISMA } from '../database/database.module';
import { ConferencingAccountLinker } from '../identity/conferencing-account-linker';
import { DomainRestrictionService } from '../organizations/domain-restriction.service';
import {
  IDENTITY_PROVIDER_PORT,
  type IdentityProviderPort,
  type SsoIdpConfig,
} from './identity-provider.port';
import { mapGroupsToRole } from './role-mapper';

/**
 * T013 (feature 032) — the JIT control-plane (US1; FR-001..FR-004). The @Public SSO login:
 *   (1) verify the assertion via IdentityProviderPort (mock HMAC) — null → DENY, NO side-effect;
 *   (2) resolve the ENABLED connection by the verified email's domain (RAW client — @Public
 *       boundary; never client-asserted) — or by an explicit connectionId, then re-check domain;
 *   (3) re-validate the email domain == boundDomain AND DomainRestrictionService.isEmailAllowed;
 *   (4) map groups → role (the pure no-broadening clamp, NEVER OWNER);
 *   (5) in ONE transaction: enforce single-active-org, find-or-create the Account
 *       (emailVerifiedAt=now ONLY because the IdP vouches the org-bound domain), find-or-create/
 *       refresh the Membership at the mapped role, upsert the ScimUser link, append the PII-free
 *       SsoLoginEvent, createSession + signAccessToken → return the SAME /auth/signin contract.
 * Every outcome is audited (sso.login_succeeded/denied + user_provisioned + user_role_mapped).
 * The RAW @Inject(PRISMA) client is scoped by the resolved-connection's org — NEVER
 * TenantPrismaService (request-scope trap on a @Public route).
 */
@Injectable()
export class SsoLoginService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(IDENTITY_PROVIDER_PORT) private readonly idp: IdentityProviderPort,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly domains: DomainRestrictionService,
    private readonly audit: AuditRecorder,
    private readonly linker: ConferencingAccountLinker,
  ) {}

  private domainOf(email: string): string | null {
    const at = email.lastIndexOf('@');
    if (at < 0) return null;
    return email.slice(at + 1).toLowerCase();
  }

  private async denied(
    cid: string,
    reason: string,
    organizationId: string | null,
    connectionId: string | null,
  ): Promise<never> {
    await this.audit.record(
      SsoScimEvents.loginDenied({ organizationId, correlationId: cid, connectionId, reason }),
    );
    throw new AppException(HttpStatus.UNAUTHORIZED, 'SSO_LOGIN_DENIED', 'SSO login was refused');
  }

  async login(
    input: { assertion: unknown; connectionId?: string },
    userAgent: string | null,
  ): Promise<{ status: 'ok' } & TokenPairResult> {
    const cid = correlationId();

    // Resolve the candidate connection FIRST (so the port has its idpConfig). If an explicit
    // connectionId is given, use it; otherwise we must verify before we can resolve by domain.
    // To verify we need a config, so: when no connectionId, we cannot know the key ref yet —
    // resolve by reading the assertion's claimed issuer? No: the port owns verification. The
    // flow: try the explicit connection, else resolve by the UNVERIFIED email domain candidate,
    // verify against THAT connection's config, then re-check the verified email's domain.
    let connection =
      input.connectionId !== undefined
        ? await this.prisma.ssoConnection.findUnique({ where: { id: input.connectionId } })
        : null;

    if (connection === null && input.connectionId === undefined) {
      // Peek the candidate email's domain from the raw blob to FIND the connection; the
      // verification below re-derives the email from the VERIFIED claims (never trusts the peek).
      const blob = input.assertion as { email?: unknown } | null;
      const peekEmail = typeof blob?.email === 'string' ? blob.email.toLowerCase() : null;
      const peekDomain = peekEmail !== null ? this.domainOf(peekEmail) : null;
      if (peekDomain !== null) {
        connection = await this.prisma.ssoConnection.findFirst({
          where: { boundDomain: peekDomain, status: 'ENABLED' },
        });
      }
    }

    if (connection === null || connection.status !== 'ENABLED') {
      return this.denied(
        cid,
        'no_enabled_connection',
        connection?.organizationId ?? null,
        connection?.id ?? null,
      );
    }

    // (1) Verify the assertion via the port (mock HMAC; null = denial, no side-effect).
    const cfg = connection.idpConfig as Partial<SsoIdpConfig>;
    if (typeof cfg.issuer !== 'string' || typeof cfg.verificationKeyRef !== 'string') {
      return this.denied(cid, 'connection_misconfigured', connection.organizationId, connection.id);
    }
    const verified = this.idp.verify({
      rawAssertion: input.assertion,
      config: { issuer: cfg.issuer, verificationKeyRef: cfg.verificationKeyRef },
      maxSkewSec: this.env.ssoAssertionMaxSkewSec,
    });
    if (verified === null) {
      return this.denied(cid, 'assertion_unverified', connection.organizationId, connection.id);
    }

    // (3) Re-validate the VERIFIED email's domain == boundDomain (never the peeked one).
    const verifiedDomain = this.domainOf(verified.email);
    if (verifiedDomain === null || verifiedDomain !== connection.boundDomain) {
      return this.denied(cid, 'domain_mismatch', connection.organizationId, connection.id);
    }
    const allow = await this.domains.isEmailAllowed(
      this.prisma,
      connection.organizationId,
      verified.email,
    );
    if (!allow.allowed) {
      return this.denied(cid, 'domain_not_allowed', connection.organizationId, connection.id);
    }

    // (4) Map groups → role (pure no-broadening clamp; NEVER OWNER).
    const mappings = await this.prisma.ssoGroupRoleMapping.findMany({
      where: { ssoConnectionId: connection.id },
    });
    const mappedRole = mapGroupsToRole({
      assertedGroups: verified.groups,
      groupMappings: mappings.map((m) => ({
        idpGroup: m.idpGroup,
        mappedRole: m.mappedRole as OrgRole,
      })),
      defaultRole: connection.defaultRole as OrgRole,
    });

    const assertionDigest = createHash('sha256').update(verified.canonicalForm).digest('hex');

    // (5) The JIT transaction.
    const conn = connection;
    const result = await this.prisma.$transaction(async (tx) => {
      // Find-or-create the Account by the verified email.
      let account = await tx.vmAccount.findUnique({ where: { email: verified.email } });
      let accountCreated = false;
      if (account === null) {
        account = await tx.vmAccount.create({
          data: {
            email: verified.email,
            displayName: verified.email,
            passwordHash: 'sso-no-password', // SSO accounts have no local password
            // The IdP vouches the org-bound domain → the email is verified on THIS trusted path.
            emailVerifiedAt: new Date(),
          },
        });
        accountCreated = true;
      } else if (account.erasedAt !== null) {
        // An erased account cannot be re-provisioned by SSO.
        return { denied: 'account_erased' as const };
      }

      // Single-active-org: an ACTIVE membership in a DIFFERENT org refuses the login.
      const otherActive = await tx.membership.findFirst({
        where: {
          accountId: account.id,
          status: 'ACTIVE',
          organizationId: { not: conn.organizationId },
        },
      });
      if (otherActive !== null) {
        return { denied: 'already_in_other_org' as const };
      }

      // Find-or-create/refresh the Membership at the mapped role (single active per org).
      let membership: Membership | null = await tx.membership.findFirst({
        where: { accountId: account.id, organizationId: conn.organizationId },
      });
      let membershipCreated = false;
      if (membership === null) {
        membership = await tx.membership.create({
          data: {
            organizationId: conn.organizationId,
            accountId: account.id,
            role: mappedRole,
            status: 'ACTIVE',
          },
        });
        membershipCreated = true;
      } else if (membership.role !== mappedRole || membership.status !== 'ACTIVE') {
        membership = await tx.membership.update({
          where: { id: membership.id },
          data: { role: mappedRole, status: 'ACTIVE', revokedAt: null },
        });
      }

      // Link/refresh the ScimUser record (externalId is the IdP's stable key).
      await tx.scimUser.upsert({
        where: {
          ssoConnectionId_externalId: {
            ssoConnectionId: conn.id,
            externalId: verified.externalId,
          },
        },
        create: {
          organizationId: conn.organizationId,
          ssoConnectionId: conn.id,
          externalId: verified.externalId,
          accountId: account.id,
          membershipId: membership.id,
          active: true,
        },
        update: { accountId: account.id, membershipId: membership.id, active: true },
      });

      // Append the PII-free per-login evidence (assertionDigest only — never the body).
      await tx.ssoLoginEvent.create({
        data: {
          organizationId: conn.organizationId,
          ssoConnectionId: conn.id,
          accountId: account.id,
          mappedRole,
          assertionDigest,
        },
      });

      // Mint the session + access token IN the same tx (the /auth/signin contract).
      const { session, refreshToken } = await this.sessions.createSession(
        account.id,
        userAgent,
        tx,
      );

      // Audit: provisioned + role-mapped + login_succeeded (all in-tx).
      await this.audit.record(
        SsoScimEvents.userProvisioned({
          organizationId: conn.organizationId,
          correlationId: cid,
          connectionId: conn.id,
          accountId: account.id,
          created: accountCreated,
        }),
        tx,
      );
      await this.audit.record(
        SsoScimEvents.userRoleMapped({
          organizationId: conn.organizationId,
          correlationId: cid,
          membershipId: membership.id,
          accountId: account.id,
          mappedRole,
          created: membershipCreated,
        }),
        tx,
      );
      await this.audit.record(
        SsoScimEvents.loginSucceeded({
          organizationId: conn.organizationId,
          correlationId: cid,
          connectionId: conn.id,
          accountId: account.id,
          mappedRole,
          assertionDigest,
        }),
        tx,
      );

      return {
        denied: null,
        account,
        membership,
        refreshToken,
        sessionId: session.id,
      };
    });

    if (result.denied !== null) {
      return this.denied(cid, result.denied, conn.organizationId, conn.id);
    }

    // 091: ensure a same-tenant canonical LMS account + link for the SSO-provisioned account (best-effort).
    await this.linker.link({ email: result.account.email, accountId: result.account.id, organizationId: conn.organizationId });

    const accessToken = await this.tokens.signAccessToken({
      sub: result.account.id,
      sid: result.sessionId,
    });
    return {
      status: 'ok',
      accessToken,
      accessTokenExpiresIn: this.tokens.accessTokenTtlSeconds,
      refreshToken: result.refreshToken,
      account: toPublicAccount(result.account),
      membership: {
        organizationId: result.membership.organizationId,
        role: result.membership.role as OrgRole,
      },
    };
  }
}
