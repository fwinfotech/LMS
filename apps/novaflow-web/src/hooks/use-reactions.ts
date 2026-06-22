import type { Reaction } from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

/**
 * Reactions on a target (050 US4), grouped by emoji with counts + reactors (the server already applies
 * the OR-set fold from @repo/collaboration). Workspace-keyed so a tenant switch purges the cache.
 */
export function useReactions(nodeId: string): UseQueryResult<Reaction[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['reactions', ws, nodeId],
    enabled: ws !== null && nodeId !== '',
    queryFn: () => client.listReactions(nodeId),
  });
}

/** Add/remove an emoji reaction; invalidates the target's reaction list on success. */
export function useReactionToggle(nodeId: string) {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { emoji: string; add: boolean }) =>
      input.add
        ? client.addReaction(nodeId, input.emoji).then(() => undefined)
        : client.removeReaction(nodeId, input.emoji),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['reactions', ws, nodeId] }),
  });
}
