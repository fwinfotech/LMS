import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, SsoConnection } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import {
  parsePresentedSecret,
  verifySecret,
} from '../integrations/credentials/credential-secret.js';

/**
 * T012 (feature 032) — the SCIM-bearer auth boundary (the 019 machine-auth-resolution
 * precedent). On the @Public /scim/v2/* surface there is NO session: a per-connection
 * bearer (vmk_<keyId>.<plaintext>) resolves EXACTLY ONE connection's org. It is resolved
 * by `scimKeyId` via the RAW global client (the auth boundary, like AuthGuard's session
 * lookup) and verified against the argon2id `scimSecretHash` (constant-time). A bad/missing
 * bearer or a non-ENABLED connection is default-denied (null) — the controller maps null to
 * 401 + audits scim.request_rejected. NEVER TenantPrismaService (request-scope trap).
 */
@Injectable()
export class ScimAuthService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /**
   * Resolve the ENABLED connection a SCIM bearer authenticates, or null. The bearer
   * travels in the `Authorization: Bearer <token>` header.
   */
  async resolveConnection(bearer: string | undefined): Promise<SsoConnection | null> {
    if (bearer === undefined || bearer.length === 0) return null;
    const token = bearer.startsWith('Bearer ') ? bearer.slice(7).trim() : bearer.trim();
    const parsed = parsePresentedSecret(token);
    if (parsed === null) return null;

    const connection = await this.prisma.ssoConnection.findUnique({
      where: { scimKeyId: parsed.keyId },
    });
    if (
      connection === null ||
      connection.status !== 'ENABLED' ||
      connection.scimSecretHash === null
    ) {
      return null;
    }
    // Constant-time verify of the FULL presented token against the stored argon2id hash.
    if (!verifySecret(token, connection.scimSecretHash)) return null;
    return connection;
  }
}
