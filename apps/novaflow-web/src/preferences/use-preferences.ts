import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useClient, useSession } from '../lib/runtime-context';
import {
  type PreferenceValues,
  readPreferences,
  resolvePreferenceNode,
  writePreferences,
} from './preference-node';

export interface PreferencesApi {
  /** The effective preference values (optimistic local overrides + persisted). */
  values: PreferenceValues;
  /** True until the persisted node has been resolved at least once. */
  isLoading: boolean;
  /** Apply + persist a partial change. Applies client-side immediately; persists in the background. */
  set: (patch: PreferenceValues) => void;
  /** True when the last persistence attempt failed (the value still applies locally). */
  persistError: boolean;
}

/**
 * Read/write account preferences (FR-029). Choices apply CLIENT-SIDE IMMEDIATELY (local optimistic
 * state) and persist idempotently in the background through the existing node-write path. A transient
 * persistence failure never blocks the user — the chosen value stays applied locally. Query keys are
 * workspace-scoped so a workspace switch re-resolves against that workspace's preference node.
 */
export function usePreferences(): PreferencesApi {
  const client = useClient();
  const qc = useQueryClient();
  const accountId = useSession((s) => s.auth?.accountId ?? null);
  const workspaceId = useSession((s) => s.auth?.workspaceId ?? null);

  const [local, setLocal] = useState<PreferenceValues>({});
  const [persistError, setPersistError] = useState(false);

  // Reset optimistic overrides when the account/workspace context changes.
  const ctxKey = `${accountId ?? ''}:${workspaceId ?? ''}`;
  const lastCtx = useRef(ctxKey);
  useEffect(() => {
    if (lastCtx.current !== ctxKey) {
      lastCtx.current = ctxKey;
      setLocal({});
      setPersistError(false);
    }
  }, [ctxKey]);

  const queryKey = ['preferences', workspaceId, accountId] as const;
  const node = useQuery({
    queryKey,
    enabled: accountId !== null && workspaceId !== null,
    queryFn: () => resolvePreferenceNode(client, accountId!),
    staleTime: Infinity,
  });

  const persisted = readPreferences(node.data);

  const persist = useMutation({
    mutationFn: async (patch: PreferenceValues) => {
      const target = node.data ?? (await resolvePreferenceNode(client, accountId!));
      return writePreferences(client, target.id, patch);
    },
    onSuccess: (updated) => {
      setPersistError(false);
      qc.setQueryData(queryKey, updated);
    },
    onError: () => {
      // Persistence failed; the optimistic local value still applies (SC-010).
      setPersistError(true);
    },
  });

  const set = useCallback(
    (patch: PreferenceValues) => {
      setLocal((prev) => ({ ...prev, ...patch }));
      if (accountId !== null && workspaceId !== null) persist.mutate(patch);
    },
    [accountId, workspaceId, persist],
  );

  return {
    values: { ...persisted, ...local },
    isLoading: node.isLoading,
    set,
    persistError,
  };
}
