import { describe, expect, it } from 'vitest';

import { NovaFlowClient } from './client';
import { isApiError } from './errors';
import {
  getUnreadCount,
  listNotifications,
  makeNotificationsRequest,
  markRead,
  type NotificationItem,
  notificationsQuery,
  updatePreferences,
} from './notifications';
import { errEnvelope, FakeTransport, ok } from './test-support';

const auth = {
  current: () => ({ token: 't', accountId: 'u1', workspaceId: 'ws1', role: 'member' }),
  refresh: () => Promise.resolve(false),
};

const item: NotificationItem = {
  id: 'n1',
  actorId: 'bob',
  kind: 'mention',
  importance: 'normal',
  channel: 'in_app',
  status: 'pending',
  action: 'deliver',
  scheduledFor: null,
  reasons: ['delivered immediately'],
  summary: 'Bob mentioned you',
  sourceId: 'task-1',
  created: '2026-06-21T00:00:00.000Z',
  updated: '2026-06-21T00:00:00.000Z',
};

describe('notificationsQuery (T023)', () => {
  it('builds an empty string with no options', () => {
    expect(notificationsQuery()).toBe('');
  });
  it('encodes the unread filter + pagination', () => {
    expect(notificationsQuery({ unreadOnly: true, limit: 10, offset: 5 })).toBe('?status=unread&limit=10&offset=5');
  });
  it('omits pagination when not provided', () => {
    expect(notificationsQuery({ unreadOnly: true })).toBe('?status=unread');
  });
});

describe('notifications slice — envelope unwrap + error mapping (T023)', () => {
  const headers = () => ({ authorization: 'Bearer t' });

  it('listNotifications unwraps the data array', async () => {
    const transport = new FakeTransport(() => ok([item]));
    const req = makeNotificationsRequest(transport, 'http://x', headers);
    expect(await listNotifications(req)).toEqual([item]);
  });

  it('listNotifications threads the query string', async () => {
    const transport = new FakeTransport(() => ok([]));
    const req = makeNotificationsRequest(transport, 'http://x', headers);
    await listNotifications(req, { unreadOnly: true, limit: 2 });
    expect(transport.sent[0]!.url).toBe('http://x/v1/notifications?status=unread&limit=2');
  });

  it('getUnreadCount unwraps the count scalar', async () => {
    const transport = new FakeTransport(() => ok({ count: 7 }));
    const req = makeNotificationsRequest(transport, 'http://x', headers);
    expect(await getUnreadCount(req)).toBe(7);
  });

  it('maps an { error: { code } } envelope to a typed ApiError', async () => {
    const transport = new FakeTransport(() => errEnvelope(404, 'NOT_FOUND'));
    const req = makeNotificationsRequest(transport, 'http://x', headers);
    await expect(markRead(req, 'missing')).rejects.toSatisfy((e: unknown) => isApiError(e) && e.code === 'NOT_FOUND');
  });

  it('updatePreferences sends a PATCH with the patch body', async () => {
    const transport = new FakeTransport(() =>
      ok({ quietStartHour: 22, quietEndHour: 7, digestHour: null, urgentBypass: true, categoryChannels: {} }),
    );
    const req = makeNotificationsRequest(transport, 'http://x', headers);
    const prefs = await updatePreferences(req, { quietStartHour: 22, quietEndHour: 7 });
    expect(prefs.quietStartHour).toBe(22);
    expect(transport.sent[0]!.method).toBe('PATCH');
    expect(JSON.parse(transport.sent[0]!.body as string)).toEqual({ quietStartHour: 22, quietEndHour: 7 });
  });
});

describe('NovaFlowClient notification methods (T023)', () => {
  it('listNotifications + getUnreadCount unwrap through the client pipeline', async () => {
    const transport = new FakeTransport((r) => {
      if (r.url.includes('unread-count')) return ok({ count: 3 });
      return ok([item]);
    });
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    expect(await client.listNotifications({ unreadOnly: true })).toEqual([item]);
    expect(await client.getUnreadCount()).toBe(3);
  });

  it('markNotificationRead carries an Idempotency-Key (unsafe write) and returns the row', async () => {
    const transport = new FakeTransport(() => ok({ ...item, status: 'read' }));
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    const r = await client.markNotificationRead('n1');
    expect(r.status).toBe('read');
    expect(transport.sent[0]!.headers['idempotency-key']).toBeTruthy();
  });

  it('markAllNotificationsRead unwraps the changed count', async () => {
    const transport = new FakeTransport(() => ok({ changed: 5 }));
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    expect(await client.markAllNotificationsRead()).toBe(5);
  });

  it('get/updateNotificationPreferences hit the right routes', async () => {
    const prefs = { quietStartHour: null, quietEndHour: null, digestHour: 8, urgentBypass: true, categoryChannels: {} };
    const transport = new FakeTransport(() => ok(prefs));
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    expect((await client.getNotificationPreferences()).digestHour).toBe(8);
    await client.updateNotificationPreferences({ digestHour: 8 });
    expect(transport.sent.map((s) => `${s.method} ${s.url}`)).toEqual([
      'GET http://x/v1/notifications/preferences',
      'PATCH http://x/v1/notifications/preferences',
    ]);
  });

  it('setNodeNotificationMuted PATCHes the per-node preference route', async () => {
    const transport = new FakeTransport(() => ok({ nodeId: 'task-1', muted: true }));
    const client = new NovaFlowClient({ baseUrl: 'http://x', auth, transport });
    const r = await client.setNodeNotificationMuted('task-1', true);
    expect(r.muted).toBe(true);
    expect(transport.sent[0]!.url).toBe('http://x/v1/nodes/task-1/notification-preference');
  });
});
