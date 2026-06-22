import type { Comment } from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

/**
 * Comments on a node (050 US1). Workspace-keyed so a tenant switch purges the cache and a stale thread
 * never bleeds across workspaces. All list/create/edit/delete logic comes from the shared api-client —
 * this hook is thin React glue.
 */
export function useComments(nodeId: string): UseQueryResult<Comment[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['comments', ws, nodeId],
    enabled: ws !== null && nodeId !== '',
    queryFn: () => client.listComments(nodeId),
  });
}

export function useCreateComment(nodeId: string) {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { body: string; parentId?: string }) =>
      client.createComment(nodeId, input.body, input.parentId ? { parentId: input.parentId } : {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['comments', ws, nodeId] }),
  });
}

export function useEditComment(nodeId: string) {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { commentId: string; body?: string; resolved?: boolean }) =>
      client.editComment(input.commentId, {
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(input.resolved !== undefined ? { resolved: input.resolved } : {}),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['comments', ws, nodeId] }),
  });
}

export function useDeleteComment(nodeId: string) {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (commentId: string) => client.deleteComment(commentId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['comments', ws, nodeId] }),
  });
}
