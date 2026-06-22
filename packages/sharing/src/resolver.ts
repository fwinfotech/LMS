import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';

import { ShareResolveError } from './errors';
import type { Share, ShareKind, ShareScopeRef } from './share';

/**
 * The SERVER-resolved view of a token (055 FR-005/FR-007). The scope here is the SOLE authority for
 * what a public/guest/intake/embed caller may see/do — it comes from the persisted row, NEVER from
 * client input. A public client cannot widen it.
 */
export interface ResolvedShare {
  shareId: string;
  workspaceId: string;
  kind: ShareKind;
  scope: ShareScopeRef;
  createdBy: string | null;
}

/**
 * Validate a persisted share row's state and project it into a {@link ResolvedShare} (055 FR-005). A
 * revoked or expired token is rejected with a DISTINCT machine-readable reason for the legitimate
 * holder's UI, while the HTTP boundary collapses all three to 404 (see {@link ShareResolveError}) so a
 * guesser cannot enumerate. A null row (token not found) is the caller's responsibility — they pass
 * `null` and this throws SHARE_NOT_FOUND.
 *
 * The clock is injected for deterministic expiry tests.
 */
export function resolveShareRow(row: Share | null, clock: Clock = systemClock): ResolvedShare {
  if (!row) {
    throw new ShareResolveError('SHARE_NOT_FOUND', 'Share not found');
  }
  if (row.revokedAt !== null) {
    throw new ShareResolveError('SHARE_REVOKED', 'Share has been revoked');
  }
  if (row.expiresAt !== null && Date.parse(row.expiresAt) <= clock.now().getTime()) {
    throw new ShareResolveError('SHARE_EXPIRED', 'Share has expired');
  }
  return {
    shareId: row.id,
    workspaceId: row.workspaceId,
    kind: row.kind,
    scope: row.scope,
    createdBy: row.createdBy,
  };
}
