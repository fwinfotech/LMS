import { apiErrorFromEnvelope } from './errors';
import type { HttpResponse, Transport } from './transport';

/**
 * 051 notifications shared client slice (T022/T041). Framework-agnostic inbox + preferences logic over
 * the transport, reused by web AND mobile. Each function unwraps the `{ data, meta }` envelope to
 * `.data` and maps an `{ error: { code } }` envelope to a typed {@link ApiError} (FR-025). The slice is
 * browser-safe: it imports nothing server-only (no pg).
 *
 * NOTE: subscribe/unsubscribe (the follow surface) is owned by Epic 050 (`follow`/`unfollow` on the
 * NovaFlowClient); this slice does NOT duplicate it. It adds only the inbox + preferences + per-node
 * notification mute surface (T048/T046).
 */

export type NotificationChannel = 'in_app' | 'email' | 'push';
export type NotificationImportance = 'low' | 'normal' | 'high' | 'urgent';
export type NotificationStatus = 'pending' | 'sent' | 'read' | 'failed';
export type NotificationAction = 'deliver' | 'batch' | 'defer';

export interface NotificationItem {
  id: string;
  actorId: string | null;
  kind: string;
  importance: NotificationImportance;
  channel: NotificationChannel;
  status: NotificationStatus;
  action: NotificationAction | null;
  scheduledFor: string | null;
  /** The "why fired" trace from the engine. */
  reasons: string[];
  summary: string;
  sourceId: string | null;
  created: string;
  updated: string;
}

export interface NotificationPreferences {
  quietStartHour: number | null;
  quietEndHour: number | null;
  digestHour: number | null;
  urgentBypass: boolean;
  categoryChannels: Record<string, NotificationChannel[]>;
}

export interface ListNotificationsOptions {
  unreadOnly?: boolean;
  limit?: number;
  offset?: number;
}

/** Build the query string for the inbox list (unread filter + pagination). */
export function notificationsQuery(opts: ListNotificationsOptions = {}): string {
  const parts: string[] = [];
  if (opts.unreadOnly) parts.push('status=unread');
  if (opts.limit !== undefined) parts.push(`limit=${encodeURIComponent(String(opts.limit))}`);
  if (opts.offset !== undefined) parts.push(`offset=${encodeURIComponent(String(opts.offset))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

/** A minimal request seam the slice runs over (provided by the NovaFlowClient). */
export interface NotificationsRequest {
  send(method: string, path: string, body?: unknown): Promise<HttpResponse>;
}

/** Unwrap a `{ data }` envelope to `.data`, mapping an `{ error }` envelope to a typed ApiError. */
function unwrap<T>(res: HttpResponse): T {
  const body = res.body as { data?: T; error?: { code: string; message?: string; details?: Record<string, unknown> }; meta?: Record<string, unknown> } | null;
  if (res.status >= 200 && res.status < 300 && body && 'data' in body) {
    return body.data as T;
  }
  throw apiErrorFromEnvelope(res.status, body ?? {});
}

export async function listNotifications(req: NotificationsRequest, opts: ListNotificationsOptions = {}): Promise<NotificationItem[]> {
  return unwrap<NotificationItem[]>(await req.send('GET', `/v1/notifications${notificationsQuery(opts)}`));
}

export async function getUnreadCount(req: NotificationsRequest): Promise<number> {
  const data = unwrap<{ count: number }>(await req.send('GET', '/v1/notifications/unread-count'));
  return data.count;
}

export async function markRead(req: NotificationsRequest, id: string): Promise<NotificationItem> {
  return unwrap<NotificationItem>(await req.send('POST', `/v1/notifications/${encodeURIComponent(id)}/read`, {}));
}

export async function markAllRead(req: NotificationsRequest): Promise<number> {
  const data = unwrap<{ changed: number }>(await req.send('POST', '/v1/notifications/read-all', {}));
  return data.changed;
}

export async function getPreferences(req: NotificationsRequest): Promise<NotificationPreferences> {
  return unwrap<NotificationPreferences>(await req.send('GET', '/v1/notifications/preferences'));
}

export async function updatePreferences(req: NotificationsRequest, patch: Partial<NotificationPreferences>): Promise<NotificationPreferences> {
  return unwrap<NotificationPreferences>(await req.send('PATCH', '/v1/notifications/preferences', patch));
}

/** Per-node notification mute toggle (T048/T046) for a node the principal already follows. */
export async function setNodeNotificationMuted(
  req: NotificationsRequest,
  nodeId: string,
  muted: boolean,
): Promise<{ nodeId: string; muted: boolean }> {
  return unwrap<{ nodeId: string; muted: boolean }>(
    await req.send('PATCH', `/v1/nodes/${encodeURIComponent(nodeId)}/notification-preference`, { muted }),
  );
}

/** Adapt a raw {@link Transport} into the slice's request seam, threading auth + base url + headers. */
export function makeNotificationsRequest(
  transport: Transport,
  baseUrl: string,
  headers: () => Record<string, string>,
): NotificationsRequest {
  return {
    send(method, path, body) {
      const h: Record<string, string> = { ...headers() };
      if (body !== undefined) h['content-type'] = 'application/json';
      return transport.send({
        method,
        url: baseUrl.replace(/\/+$/, '') + path,
        headers: h,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    },
  };
}
