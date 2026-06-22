import type { ListNotificationsOptions, NotificationItem, NotificationPreferences } from '@repo/novaflow-api-client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

import { useClient, useSession } from '../lib/runtime-context';

function useWorkspaceId(): string | null {
  return useSession((s) => s.auth?.workspaceId ?? null);
}

/**
 * 051 notifications hooks (T024/T042). Thin React glue over the shared api-client; all list/count/
 * mark/prefs logic lives in @repo/novaflow-api-client (reused by mobile). Every query is workspace-keyed so
 * a tenant switch purges the cache and no notification bleeds across workspaces (Art. II).
 */
export function useNotifications(opts: ListNotificationsOptions = {}): UseQueryResult<NotificationItem[]> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['notifications', ws, opts.unreadOnly ?? false, opts.limit ?? null, opts.offset ?? null],
    enabled: ws !== null,
    queryFn: () => client.listNotifications(opts),
  });
}

export function useUnreadCount(): UseQueryResult<number> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['notifications-unread-count', ws],
    enabled: ws !== null,
    queryFn: () => client.getUnreadCount(),
  });
}

export function useMarkNotificationRead() {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => client.markNotificationRead(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications', ws] });
      void qc.invalidateQueries({ queryKey: ['notifications-unread-count', ws] });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => client.markAllNotificationsRead(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications', ws] });
      void qc.invalidateQueries({ queryKey: ['notifications-unread-count', ws] });
    },
  });
}

export function useNotificationPreferences(): UseQueryResult<NotificationPreferences> {
  const client = useClient();
  const ws = useWorkspaceId();
  return useQuery({
    queryKey: ['notification-preferences', ws],
    enabled: ws !== null,
    queryFn: () => client.getNotificationPreferences(),
  });
}

export function useUpdateNotificationPreferences() {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<NotificationPreferences>) => client.updateNotificationPreferences(patch),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notification-preferences', ws] }),
  });
}

/** Mute/enable notifications for a node the user already follows (T049; 050 owns the follow control). */
export function useNodeNotificationMute(nodeId: string) {
  const client = useClient();
  const ws = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (muted: boolean) => client.setNodeNotificationMuted(nodeId, muted),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notification-preferences', ws] }),
  });
}
