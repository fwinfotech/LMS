import type { ConferencingProviderPort, LiveSessionRepository } from '../domain/ports';

/**
 * 043 — the provision-pending retry use case (FR-002, D3). Claims a batch of `pending_provider` sessions
 * (the repo uses FOR UPDATE SKIP LOCKED so concurrent workers never double-provision), retries the
 * provider `createMeeting`, and on success stamps the coordinates + `provisioning='ready'`. On continued
 * failure the session stays pending (bounded) — it is never lost. Idempotent + retry-safe.
 */
export const provisionPending = async (
  repo: LiveSessionRepository,
  provider: ConferencingProviderPort,
  opts: { batch?: number } = {},
): Promise<{ provisioned: number; stillPending: number }> => {
  const sessions = await repo.claimPendingProvider(opts.batch ?? 25);
  let provisioned = 0;
  let stillPending = 0;
  for (const session of sessions) {
    try {
      const meeting = await provider.createMeeting({
        tenantId: session.tenantId,
        sessionId: session.id,
        title: session.title,
        startAt: session.startAt,
        durationMinutes: session.expectedDurationMinutes,
        recordingEnabled: session.recordingEnabled,
      });
      await repo.patch(session.tenantId, session.id, {
        provisioning: 'ready',
        providerMeetingId: meeting.providerMeetingId,
        joinUrl: meeting.joinUrl,
        hostUrl: meeting.hostUrl,
      });
      provisioned += 1;
    } catch {
      stillPending += 1; // leave pending; a later tick retries (FR-002)
    }
  }
  return { provisioned, stillPending };
};
