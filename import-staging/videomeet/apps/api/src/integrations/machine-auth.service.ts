import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  Account,
  Membership,
  MachineCredential,
  Organization,
  PrismaClient,
} from '@repo/database';
import { type OrgRole } from '@repo/shared';
import { AppException } from '../common/app.exception.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';
import { TokenService } from '../auth/token.service.js';
import { parsePresentedSecret, verifySecret } from './credentials/credential-secret.js';

/**
 * T023 — machine-auth resolution (feature 019, US1). Resolves a synthetic
 * RequestActor from a presented API key (`vmk_<keyId>.<secret>`) or an OAuth JWT
 * (the client-credentials access token). The credential carries its own org (NOT
 * the tenant client — this is the auth boundary, like AuthGuard's session lookup).
 * A non-ACTIVE / expired credential default-denies (401). The resolved actor maps
 * to the SAME six-role matrix via its synthetic membership.role; no new privilege
 * path exists. Pure of secret logging.
 */
@Injectable()
export class MachineAuthService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly tokens: TokenService,
  ) {}

  /** True when the bearer value looks like a machine credential (vmk_ key or public_api JWT). */
  static looksLikeApiKey(bearer: string): boolean {
    return bearer.startsWith('vmk_');
  }

  private assertUsable(credential: MachineCredential): void {
    if (credential.status === 'REVOKED') {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'CREDENTIAL_REVOKED',
        'This credential has been revoked',
      );
    }
    if (credential.status === 'ROTATED' || credential.status === 'EXPIRED') {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'CREDENTIAL_EXPIRED',
        'This credential is no longer valid',
      );
    }
    if (credential.expiresAt !== null && credential.expiresAt.getTime() <= Date.now()) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'CREDENTIAL_EXPIRED',
        'This credential has expired',
      );
    }
  }

  private async toActor(
    credential: MachineCredential,
    correlationId: string,
  ): Promise<RequestActor> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: credential.organizationId },
    });
    if (organization === null) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_TOKEN',
        'Credential organization not found',
      );
    }
    // Stamp last-used (best-effort visibility, key management FR-005).
    await this.prisma.machineCredential.update({
      where: { id: credential.id },
      data: { lastUsedAt: new Date() },
    });

    // A synthetic account: a machine credential is itself the second factor (issued
    // by an MFA-verified owner), so mfaState=ENABLED — its mapped role's full perms
    // (incl. MFA-gated privileged perms) are usable, gated ONLY by the matrix +
    // the permissionSubset. The synthetic account is never persisted / never read.
    const account: Account = {
      id: `machine:${credential.id}`,
      email: `machine+${credential.keyId}@machine.local`,
      emailVerifiedAt: credential.createdAt,
      displayName: credential.label,
      passwordHash: '',
      passwordUpdatedAt: credential.createdAt,
      failedSignInCount: 0,
      lockedUntil: null,
      mfaState: 'ENABLED',
      mfaSecretEnc: null,
      mfaEnabledAt: credential.createdAt,
      erasedAt: null,
      createdAt: credential.createdAt,
      updatedAt: credential.updatedAt,
    };
    const membership: Membership & { organization: Organization } = {
      id: `machine-membership:${credential.id}`,
      organizationId: credential.organizationId,
      accountId: account.id,
      role: credential.mappedRole as OrgRole,
      status: 'ACTIVE',
      invitationId: null,
      revokedAt: null,
      createdAt: credential.createdAt,
      updatedAt: credential.updatedAt,
      organization,
    };
    return {
      accountId: account.id,
      sessionId: `machine-session:${credential.id}`,
      account,
      membership,
      correlationId,
      machine: {
        credentialId: credential.id,
        permissionSubset: credential.permissionSubset,
      },
    };
  }

  /** Resolve from a presented `vmk_<keyId>.<secret>` API key. */
  async resolveFromApiKey(
    presented: string,
    correlationId: string,
  ): Promise<RequestActor> {
    const parsed = parsePresentedSecret(presented);
    if (parsed === null) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_TOKEN',
        'Malformed credential',
      );
    }
    const credential = await this.prisma.machineCredential.findUnique({
      where: { keyId: parsed.keyId },
    });
    if (
      credential === null ||
      credential.kind !== 'API_KEY' ||
      !verifySecret(parsed.plaintext, credential.secretHash)
    ) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_TOKEN',
        'Invalid credential',
      );
    }
    this.assertUsable(credential);
    return this.toActor(credential, correlationId);
  }

  /** Resolve from a verified OAuth client-credentials access token (JWT). */
  async resolveFromOAuthJwt(
    token: string,
    correlationId: string,
  ): Promise<RequestActor | null> {
    const claims = await this.tokens.verifyPublicApiToken(token);
    if (claims === null) return null;
    const credential = await this.prisma.machineCredential.findUnique({
      where: { id: claims.credentialId },
    });
    if (
      credential === null ||
      credential.kind !== 'OAUTH_CLIENT' ||
      credential.organizationId !== claims.org
    ) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_TOKEN',
        'Invalid token',
      );
    }
    this.assertUsable(credential);
    return this.toActor(credential, correlationId);
  }

  /**
   * Verify an OAUTH_CLIENT credential by client_id + client_secret (the
   * /oauth/token grant). Returns the credential or throws the typed 401.
   */
  async verifyOAuthClient(
    clientId: string,
    clientSecret: string,
  ): Promise<MachineCredential> {
    const credential = await this.prisma.machineCredential.findUnique({
      where: { keyId: clientId },
    });
    if (
      credential === null ||
      credential.kind !== 'OAUTH_CLIENT' ||
      !verifySecret(clientSecret, credential.secretHash)
    ) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        'INVALID_TOKEN',
        'Invalid client credentials',
      );
    }
    this.assertUsable(credential);
    return credential;
  }
}
