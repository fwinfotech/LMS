import type { OrgRole } from '@repo/conferencing-domain';

import type { ActorRequest } from '../common/request-actor.js';
import type { RedactionProfile } from './audit-redaction.js';

/**
 * Resolves the viewer's redaction profile (R-G/R-E) server-side from the
 * authenticated role — the client cannot assert a HIGHER profile. The six-role
 * model (001) is fixed; "support" is a PROFILE, not a 7th role:
 *
 * - AUDITOR → `auditor` (read-only-but-sees-evidence; read-onlyness is the
 *   absence of any write route).
 * - OWNER / ADMIN → `admin` (the full permitted trail).
 * - The metadata-only `support` troubleshooting view is opt-in via `?view=support`
 *   — a permitted viewer (any `audit:read` holder) may DOWN-grade to it to
 *   troubleshoot without seeing private content. A viewer can never UP-grade past
 *   their role's profile (a support request only ever redacts MORE).
 *
 * The concrete grant that designates a support member is a 014/admin-policy
 * detail (recorded Assumption); the explicit `?view=support` downgrade lets the
 * compliance console render the metadata-only view today, server-enforced.
 */
export function resolveRedactionProfile(
  request: ActorRequest,
  viewParam: string | undefined,
): RedactionProfile {
  if (viewParam === 'support') {
    return 'support';
  }
  const role = request.actor?.membership?.role as OrgRole | undefined;
  if (role === 'AUDITOR') {
    return 'auditor';
  }
  // OWNER / ADMIN (the only other roles holding audit:read) → admin.
  return 'admin';
}
