import type { Prisma } from '@repo/conferencing-db';
import type { TenantClient } from '@repo/conferencing-db';

/**
 * The set of `targetId`s and the correlation ids that together identify a
 * session's audit events. Events are correlated to a session by:
 *  - a direct `MediaSession` target (`targetId = mediaSessionId`), and
 *  - a `Recording` / recording-event target whose recording belongs to the
 *    session (resolved to concrete recording ids), and
 *  - the `correlationId`s of those events (so a sibling event recorded in the
 *    same request — e.g. a denial — is included).
 *
 * Reused by the explorer (`sessionRef` filter, T037) and the timeline (T042) so
 * both share ONE predicate (no drift).
 */
export interface SessionEventKeys {
  /** Concrete recording ids for the session (for `Recording`-targeted events). */
  recordingIds: string[];
  /** The meeting ref for the session (for the timeline `session` header). */
  meetingRef: string | null;
  /** True when the session ref resolves to a real, tenant-visible session. */
  exists: boolean;
}

/** Resolves the recording ids + meeting ref for a session ref (tenant-scoped). */
export async function resolveSessionKeys(
  tenant: TenantClient,
  sessionRef: string,
): Promise<SessionEventKeys> {
  const session = await tenant.mediaSession.findUnique({
    where: { id: sessionRef },
    select: { id: true, meetingId: true },
  });
  const recordings = await tenant.recording.findMany({
    where: { mediaSessionId: sessionRef },
    select: { id: true },
  });
  return {
    recordingIds: recordings.map((r) => r.id),
    meetingRef: session?.meetingId ?? null,
    exists: session !== null || recordings.length > 0,
  };
}

/**
 * Builds the `where.OR` that selects exactly a session's events: the direct
 * `MediaSession` target plus any `Recording`/recording-event target that belongs
 * to the session. (Tenant scoping is applied by the caller's tenant client.)
 */
export function sessionEventPredicate(
  sessionRef: string,
  keys: SessionEventKeys,
): Prisma.AuditEventWhereInput {
  const or: Prisma.AuditEventWhereInput[] = [{ targetType: 'MediaSession', targetId: sessionRef }];
  if (keys.recordingIds.length > 0) {
    or.push({
      targetType: { in: ['Recording', 'RecordingAccessGrant'] },
      targetId: { in: keys.recordingIds },
    });
  }
  return { OR: or };
}
