import type { PrismaClient } from '@repo/database';

import { verifyLmsAccessToken } from '../../identity/lms-access-token';
import type { RequestActor } from '../common/request-actor';

/**
 * 075 LMS unified-login bridge for the conferencing (VideoMeet) surface. An LMS access token + a
 * `conferencing` identity link (071-073) resolves the linked VmAccount's DB-authoritative actor — the SAME
 * shape the session path builds, so the unchanged PermissionsGuard authorizes it identically. The
 * membership (and thus the org role) is loaded fresh from Postgres; the LMS token's role is NEVER consulted
 * (no cross-product escalation — `verifyLmsAccessToken` doesn't even return it). No link, or an erased
 * VmAccount, resolves no actor (uniform 401). Additive: a real VideoMeet session token never reaches here
 * (it verifies on the session path first).
 */
export async function resolveLmsConferencingActor(
  token: string,
  prisma: PrismaClient,
  correlationId: string,
): Promise<RequestActor | null> {
  const lms = verifyLmsAccessToken(token);
  if (lms === null) return null;

  const link = await prisma.productAccountLink.findFirst({
    where: { accountId: lms.accountId, tenantId: lms.tenantId, provider: 'conferencing' },
    select: { providerAccountId: true },
  });
  if (link === null) return null; // the LMS account isn't linked to a VideoMeet account

  const account = await prisma.vmAccount.findUnique({
    where: { id: link.providerAccountId },
    include: { memberships: { where: { status: 'ACTIVE' }, include: { organization: true } } },
  });
  if (account === null || account.erasedAt !== null) return null;

  const { memberships, ...acct } = account;
  return {
    accountId: acct.id,
    sessionId: '', // an LMS-bridged actor has no VideoMeet session (it is managed via the LMS session)
    account: acct,
    membership: memberships[0] ?? null, // DB membership role only — never the LMS token's role
    correlationId,
  };
}

/**
 * 075 cutover switch — whether the native VideoMeet session-auth fallback is active for the conferencing
 * surface. Default ON (backward compatible); set `AUTH_CONFERENCING_NATIVE_FALLBACK=0` to retire it so the
 * LMS bridge (085) becomes the only human auth path. Scope: this gates ONLY the native vmSession path in
 * the AuthGuard. It does NOT gate the `vmk_`/OAuth machine credentials (resolved by the earlier
 * MachineAuthGuard) or SCIM. Never set this to `0` in production before the cutover prerequisites are met
 * — see docs/AUTH-CUTOVER-RUNBOOK.md.
 */
export function conferencingNativeFallbackEnabled(): boolean {
  return process.env.AUTH_CONFERENCING_NATIVE_FALLBACK !== '0';
}
