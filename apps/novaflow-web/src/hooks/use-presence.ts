import type { PresenceViewer } from '@repo/novaflow-api-client';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useClient, useSession } from '../lib/runtime-context';

export interface UsePresenceOptions {
  /** Heartbeat cadence (default ~15s). Tests pass a large value to disable the interval. */
  heartbeatMs?: number;
  /** Viewer-poll cadence (default ~4s). */
  pollMs?: number;
  /** When false, no heartbeat is posted (read-only viewer list). */
  heartbeat?: boolean;
}

const DEFAULT_HEARTBEAT_MS = 15_000;
const DEFAULT_POLL_MS = 4_000;

/**
 * Presence awareness for a node (052, US2): posts a heartbeat on an interval, polls the current
 * viewers, and sends an explicit leave on unmount. Keyed by the ACTIVE workspace so a workspace switch
 * purges the cache (WORKSPACE-PURGE) and never shows a stale tenant's viewers (Art. II). The viewer
 * list surfaces its error so the UI renders a banner and never blank-screens (Art. IX).
 */
export function usePresence(
  nodeId: string | null,
  opts: UsePresenceOptions = {},
): UseQueryResult<PresenceViewer[]> {
  const client = useClient();
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);
  const heartbeatMs = opts.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  const doHeartbeat = opts.heartbeat ?? true;
  const enabled = nodeId !== null && workspaceId !== null;

  // Heartbeat-on-interval + leave-on-unmount. A failed heartbeat is swallowed (presence is lossy by
  // design — a missed beat simply lets the viewer expire).
  useEffect(() => {
    if (!enabled || !nodeId || !doHeartbeat) return;
    let cancelled = false;
    const beat = () => {
      client.heartbeat(nodeId).catch(() => undefined);
    };
    beat();
    const handle = setInterval(beat, heartbeatMs);
    return () => {
      cancelled = true;
      clearInterval(handle);
      client.leavePresence(nodeId).catch(() => undefined);
      void cancelled;
    };
  }, [client, nodeId, enabled, doHeartbeat, heartbeatMs]);

  return useQuery({
    queryKey: ['presence', workspaceId, nodeId],
    enabled,
    refetchInterval: enabled ? pollMs : false,
    queryFn: () => client.getPresence(nodeId as string),
  });
}
