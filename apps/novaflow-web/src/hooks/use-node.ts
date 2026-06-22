import type {
  CreateNodeInput,
  EffectivePermission,
  Grant,
  GraphNode,
  ImpactResult,
  PermissionLevel,
  Properties,
} from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';
import { useSyncEngine } from './use-sync';

function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

export function useNode(id: string): UseQueryResult<GraphNode> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['node', ws, id],
    enabled: ws !== null && id !== '',
    queryFn: () => client.getNode(id),
  });
}

export function useImpact(id: string): UseQueryResult<ImpactResult> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['impact', ws, id],
    enabled: ws !== null && id !== '',
    queryFn: () => client.impact(id),
  });
}

/** Create a node through the offline-first SyncEngine — queued when offline, replayed on reconnect. */
export function useCreateNode() {
  const engine = useSyncEngine();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateNodeInput) => engine.createNode(input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['nodes'] }),
  });
}

export function useUpdateNode() {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, properties }: { id: string; properties: Properties }) => client.updateNode(id, properties),
    onSuccess: (node) => {
      void qc.invalidateQueries({ queryKey: ['node', ws, node.id] });
      void qc.invalidateQueries({ queryKey: ['nodes'] });
    },
  });
}

export function useDeleteNode() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => client.deleteNode(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['nodes'] }),
  });
}

// --- 056: effective-permission preview + grant (client levels gate UI affordances ONLY; the server is
// the sole authority, Art. III / FR-027). ---

/** Preview the caller's own effective permission on a node (GET /v1/nodes/:id/effective-permission). */
export function useEffectivePermission(id: string): UseQueryResult<EffectivePermission> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['effective-permission', ws, id],
    enabled: ws !== null && id !== '',
    queryFn: () => client.effectivePermission(id),
  });
}

export function useGrantAccess() {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ nodeId, subject, level }: { nodeId: string; subject: string; level: PermissionLevel }): Promise<Grant> =>
      client.grantAccess(nodeId, { subject, level }),
    onSuccess: (_g, vars) => {
      void qc.invalidateQueries({ queryKey: ['effective-permission', ws, vars.nodeId] });
    },
  });
}
