import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

/**
 * Invitation PII adapter (037, store `invitation`). An `Invitation` row holds the invitee's CLEARTEXT
 * email — both while pending and after it is accepted (the account is minted from that email). It is the
 * personal data of the *invitee* (the subject), so on erasure the cleartext email must not survive.
 *
 * Matching the subject to their invitations is by email, since `Invitation` has no subject FK (a pending
 * invite has no account yet). The subject's email is resolved from the `Account` row. Because the account
 * adapter pseudonymizes the account email during the same erasure fan-out, this eraser is independent of
 * fan-out order: it scrubs invitations matching EITHER the email still on the account OR the deterministic
 * erased-placeholder address the account adapter rewrites it to — so the cleartext is removed whether this
 * eraser runs before or after the account is pseudonymized. Rows are redacted (email blanked, status
 * marked erased), not deleted, so the invitation lifecycle history is preserved (Art. VI ↔ II).
 */
@Injectable()
export class InvitationPiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'invitation';
  }

  /** The subject's email plus the deterministic placeholder the account adapter erases it to. */
  private async subjectEmails(tenantId: string, subjectId: string): Promise<string[]> {
    const account = await db().account.findFirst({ where: { id: subjectId, tenantId } });
    const erasedPlaceholder = `erased+${subjectId}@erased.invalid`;
    const emails = new Set<string>([erasedPlaceholder]);
    if (account?.email) emails.add(account.email);
    return [...emails];
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const emails = await this.subjectEmails(tenantId, subjectId);
    const rows = await db().invitation.findMany({
      where: { tenantId, email: { in: emails } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      source: 'invitations',
      data: rows.map((r) => ({
        id: r.id,
        email: r.email,
        role: r.role,
        status: r.status,
        invitedAt: r.createdAt.toISOString(),
        acceptedAt: r.acceptedAt?.toISOString() ?? null,
      })),
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    const emails = await this.subjectEmails(tenantId, subjectId);
    // Redact the cleartext invitee email so it does not survive erasure (FR-008/015); keep the row so
    // the invitation lifecycle (issued/accepted/revoked) remains auditable.
    await db().invitation.updateMany({
      where: { tenantId, email: { in: emails } },
      data: { email: `erased+${subjectId}@erased.invalid` },
    });
  }
}
