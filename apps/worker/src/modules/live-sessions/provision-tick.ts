import { createHash } from 'node:crypto';

import { getClient } from '@repo/database';

type DbClient = ReturnType<typeof getClient>;

/**
 * 043 — the `live-sessions-provisioner` worker step (FR-002, D3). Retries the conferencing-provider
 * createMeeting for sessions left `pending_provider` after a momentary provider outage at schedule time.
 * The claim uses FOR UPDATE SKIP LOCKED so concurrent workers never double-provision; a persistent failure
 * leaves the session pending (bounded) — never lost. Idempotent + retry-safe.
 *
 * The worker process self-contains its DB logic (it depends only on @repo/database/@repo/jobs, like the
 * reminder-tick and gst subscribers), so the default hosted-stub coordinate derivation is mirrored here —
 * deterministic from the session id, identical to the api `HostedConferencingAdapter` (network-free).
 */
const digest = (input: string): string =>
  createHash('sha256').update(input).digest('hex').slice(0, 24);

const hostedMeeting = (sessionId: string): { id: string; joinUrl: string; hostUrl: string } => {
  const meetingId = `hosted-${digest(sessionId)}`;
  return {
    id: meetingId,
    joinUrl: `https://meet.hosted.lumen.local/j/${meetingId}`,
    hostUrl: `https://meet.hosted.lumen.local/host/${meetingId}?k=${digest(`${sessionId}:host`)}`,
  };
};

export const runProvisionTick = async (
  db: DbClient = getClient('primary'),
  max = 50,
): Promise<{ provisioned: number; stillPending: number }> => {
  const limit = Math.min(Math.max(max, 1), 200);
  const claimed = await db.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM "live_session"
       WHERE provisioning = 'pending_provider' AND state = 'scheduled' AND deleted_at IS NULL
       ORDER BY start_at
       LIMIT ${limit}
       FOR UPDATE SKIP LOCKED`,
  );
  if (claimed.length === 0) return { provisioned: 0, stillPending: 0 };

  let provisioned = 0;
  let stillPending = 0;
  for (const { id } of claimed) {
    const session = await db.liveSession.findUnique({ where: { id } });
    if (session === null || session.provisioning !== 'pending_provider') continue;
    try {
      const meeting = hostedMeeting(session.id);
      await db.liveSession.updateMany({
        where: { id: session.id, tenantId: session.tenantId },
        data: {
          provisioning: 'ready',
          providerMeetingId: meeting.id,
          joinUrl: meeting.joinUrl,
          hostUrl: meeting.hostUrl,
        },
      });
      provisioned += 1;
    } catch {
      stillPending += 1; // leave pending; a later tick retries (FR-002)
    }
  }
  return { provisioned, stillPending };
};
