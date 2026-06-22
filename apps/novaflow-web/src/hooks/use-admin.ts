import type {
  LegalHold,
  Member,
  RetentionRule,
  ScimConnection,
  Session,
  SsoConnection,
  VerifyResult,
} from '@repo/novaflow-api-client';
import {
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

/**
 * Admin Console data hooks (057 US7). All are keyed by the active workspace so a workspace switch purges
 * the cache (Art. II). Errors propagate so each panel renders a banner (never a blank screen, Art. IX);
 * the client's single-flight refresh handles a 401 once.
 */
function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

export function useMembers(): UseQueryResult<Member[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({ queryKey: ['admin-members', ws], enabled: ws !== null, queryFn: () => client.listMembers(ws!) });
}

export function useSessions(): UseQueryResult<Session[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({ queryKey: ['admin-sessions', ws], enabled: ws !== null, queryFn: () => client.listSessions(ws!) });
}

export function useRevokeSession(): UseMutationResult<unknown, unknown, string> {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => client.revokeSession(ws!, sessionId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-sessions', ws] }),
  });
}

export function useSsoConnections(): UseQueryResult<SsoConnection[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({ queryKey: ['admin-sso', ws], enabled: ws !== null, queryFn: () => client.listSsoConnections(ws!) });
}

export function useScimConnections(): UseQueryResult<ScimConnection[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({ queryKey: ['admin-scim', ws], enabled: ws !== null, queryFn: () => client.listScimConnections(ws!) });
}

export function useRotateScimToken(): UseMutationResult<{ connId: string; token: string }, unknown, string> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useMutation({ mutationFn: (connId: string) => client.rotateScimToken(ws!, connId) });
}

export function useToggleSsoEnforced(): UseMutationResult<unknown, unknown, { connId: string; enforced: boolean }> {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ connId, enforced }: { connId: string; enforced: boolean }) =>
      client.updateSsoConnection(ws!, connId, { enforced }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-sso', ws] }),
  });
}

export function useVerifyAudit(): UseMutationResult<VerifyResult, unknown, void> {
  const client = useClient();
  return useMutation({ mutationFn: () => client.verifyAudit() });
}

export function useRetentionRules(): UseQueryResult<RetentionRule[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({ queryKey: ['admin-retention', ws], enabled: ws !== null, queryFn: () => client.listRetentionRules(ws!) });
}

export function useCreateRetentionRule(): UseMutationResult<RetentionRule, unknown, { name: string; scopeQuery: string; ageSeconds: number }> {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; scopeQuery: string; ageSeconds: number }) => client.createRetentionRule(ws!, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-retention', ws] }),
  });
}

export function useLegalHolds(): UseQueryResult<LegalHold[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({ queryKey: ['admin-holds', ws], enabled: ws !== null, queryFn: () => client.listLegalHolds(ws!) });
}

export function usePlaceLegalHold(): UseMutationResult<LegalHold, unknown, { name: string; reason?: string; subjectId?: string; scopeQuery?: string }> {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; reason?: string; subjectId?: string; scopeQuery?: string }) => client.placeLegalHold(ws!, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-holds', ws] }),
  });
}

export function useReleaseLegalHold(): UseMutationResult<LegalHold, unknown, string> {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (holdId: string) => client.releaseLegalHold(ws!, holdId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-holds', ws] }),
  });
}

export function useErase(): UseMutationResult<unknown, unknown, string> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useMutation({ mutationFn: (subjectId: string) => client.erase(ws!, subjectId) });
}

export function useDsarExport(): UseMutationResult<unknown, unknown, string> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useMutation({ mutationFn: (subjectId: string) => client.dsarExport(ws!, subjectId) });
}
