import type { Subscription } from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

/** The requester's subscriptions (050 US3), workspace-scoped + workspace-keyed. */
export function useSubscriptions(): UseQueryResult<Subscription[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['subscriptions', ws],
    enabled: ws !== null,
    queryFn: () => client.listSubscriptions(),
  });
}

/** Whether the requester follows a given node (derived from the subscriptions list). */
export function useIsFollowing(nodeId: string): boolean {
  const subs = useSubscriptions();
  return (subs.data ?? []).some((s) => s.nodeId === nodeId);
}

/** Follow/unfollow a node; invalidates the subscriptions list on success. */
export function useFollowToggle() {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { nodeId: string; follow: boolean }) =>
      input.follow ? client.follow(input.nodeId).then(() => undefined) : client.unfollow(input.nodeId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['subscriptions', ws] }),
  });
}
