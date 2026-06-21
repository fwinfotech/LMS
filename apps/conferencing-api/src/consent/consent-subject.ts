import type { OrgRole, PrismaClient } from '@repo/conferencing-db';

/** A resolved consent subject — the data principal whose standing is evaluated/recorded. */
export interface ResolvedConsentSubject {
  /** 'acct:<id>' | 'guest:<id>' — matches ConsentRecord.subjectKey. */
  readonly subjectKey: string;
  readonly subjectType: 'ACCOUNT' | 'GUEST';
  readonly subjectAccountId: string | null;
  readonly subjectGuestId: string | null;
  /** The subject's org role (null for a guest) — drives audienceRole filtering. */
  readonly role: OrgRole | null;
}

/** Parse the resolved identity key into its parts ('acct:<id>' | 'guest:<id>'). */
export function parseSubjectKey(
  subjectKey: string,
): { type: 'ACCOUNT' | 'GUEST'; id: string } | null {
  if (subjectKey.startsWith('acct:')) {
    return { type: 'ACCOUNT', id: subjectKey.slice('acct:'.length) };
  }
  if (subjectKey.startsWith('guest:')) {
    return { type: 'GUEST', id: subjectKey.slice('guest:'.length) };
  }
  return null;
}

/**
 * Resolve a member's ACTIVE org role from a subjectKey ('acct:<id>'); null for a guest or
 * a member with no active membership in the org. Used for audienceRole filtering in the
 * evaluator (a policy scoped to PARTICIPANT only applies to a PARTICIPANT).
 */
export async function subjectRoleFor(
  prisma: PrismaClient,
  organizationId: string,
  subjectKey: string,
): Promise<OrgRole | null> {
  const parsed = parseSubjectKey(subjectKey);
  if (parsed === null || parsed.type === 'GUEST') return null;
  const membership = await prisma.membership.findFirst({
    where: { organizationId, accountId: parsed.id, status: 'ACTIVE' },
    select: { role: true },
  });
  return membership?.role ?? null;
}
