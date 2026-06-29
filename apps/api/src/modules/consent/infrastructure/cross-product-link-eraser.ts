import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';
import type { SubjectDataEraser } from '../domain/ports';

const db = () => getClient('primary');

/** Stable pseudonym for a linked account's email — keyed by the linked id so it's unique + idempotent. */
const erasedEmail = (linkedId: string): string => `erased+${linkedId}@erased.invalid`;

/**
 * Cross-product account erasure (review H3). When an LMS `Account` is erased, the same person's LINKED
 * product accounts — a `VmAccount` (conferencing) and/or an `NfAccount` (workspace), resolved through
 * `product_account_link` — would otherwise retain recoverable cleartext PII (email, display name, the
 * password/credential digest, the MFA secret). The canonical-Account cutover (095) shipped WITHOUT this
 * coordinator, so the LMS completeness gate stayed green while satellite PII survived.
 *
 * This eraser is part of the `user_profile` (identity-anchor) fan-out: it resolves the subject's links
 * TENANT-SCOPED and, for each linked account, (a) pseudonymizes the identity fields and (b) destroys the
 * credential/recovery vectors that would otherwise DEFEAT the erasure — live sessions, MFA recovery codes,
 * pending verification/reset tokens, and federated (SSO) identities (an adversarial review flagged these as
 * the real recovery surface, and the canonical LMS account eraser already revokes sessions; this keeps the
 * satellites at parity). Idempotent — the pseudonym is deterministic in the linked id and the revokes/
 * deletes are no-ops on replay.
 *
 * SCOPE (flagged follow-up): this renders the linked ACCOUNT identity + auth vectors unrecoverable (the H3
 * invariant). The person's deeper product data — meetings/chat (conferencing), documents/audit/notification
 * payloads (workspace), and per-subject encryption keys — is each product's FULL rights-erasure flow (the
 * conferencing ErasureOrchestrator + a workspace equivalent), a stronger, separate follow-up. Audit/consent
 * and membership rows are deliberately RETAINED as pseudonymous references (Art. VI ↔ II).
 */
@Injectable()
export class CrossProductLinkEraser implements SubjectDataEraser {
  storeKey(): StoreKey {
    return 'user_profile';
  }

  async erase(tenantId: string, subjectId: string, now: Date): Promise<void> {
    // Tenant-scoped link resolution: only THIS tenant's subject's links (product_account_link is unique on
    // (tenantId, accountId, provider) and globally on (provider, providerAccountId)), so a cross-tenant
    // actor can never steer this at another org's product account.
    const links = await db().productAccountLink.findMany({
      where: { accountId: subjectId, tenantId },
    });
    for (const link of links) {
      if (link.provider === 'conferencing') {
        await this.eraseVmAccount(link.providerAccountId, now);
      } else if (link.provider === 'workspace') {
        await this.eraseNfAccount(link.providerAccountId, now);
      }
    }
  }

  private async eraseVmAccount(accountId: string, now: Date): Promise<void> {
    await db().vmAccount.updateMany({
      where: { id: accountId },
      data: {
        email: erasedEmail(accountId),
        displayName: '[erased]',
        passwordHash: '',
        emailVerifiedAt: null,
        mfaSecretEnc: null,
        mfaState: 'DISABLED',
        mfaEnabledAt: null,
        erasedAt: now,
      },
    });
    // Kill the recovery surface: revoke live sessions, drop MFA recovery codes + pending tokens.
    await db().vmSession.updateMany({
      where: { accountId, revokedAt: null },
      data: { revokedAt: now, revokedReason: 'user_revoked' },
    });
    await db().mfaRecoveryCode.deleteMany({ where: { accountId } });
    await db().verificationToken.deleteMany({ where: { accountId } });
  }

  private async eraseNfAccount(accountId: string, now: Date): Promise<void> {
    await db().nfAccount.updateMany({
      where: { id: accountId },
      data: {
        email: erasedEmail(accountId),
        displayName: '',
        credentialDigest: null,
        deleted: now,
      },
    });
    // Kill the recovery surface: revoke workspace sessions + remove federated (SSO) re-auth identities.
    await db().nfSession.updateMany({
      where: { accountId, revoked: false },
      data: { revoked: true },
    });
    await db().nfFederatedIdentity.deleteMany({ where: { accountId } });
  }
}
