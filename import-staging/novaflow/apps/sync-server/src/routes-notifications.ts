import type { GraphService } from '@novaflow/graph-core';
import type { Channel } from '@novaflow/notifications';
import { PolicyService } from '@novaflow/permissions';
import { envelope, ForbiddenError, NotFoundError, ValidationFailedError } from '@novaflow/shared-kernel';
import type { FastifyInstance } from 'fastify';

import { authorize, policyPrincipal, requirePrincipal } from './guards';
import type { NotificationRow, PreferencesRow } from './notifications/repository';
import type { NotificationService } from './notifications/service';

/**
 * 051 notification routes (T019/T040/T046, FR-020..028). The inbox + preferences + per-node mute
 * surface over the `{ data, meta }` envelope with machine-readable codes. The recipient is ALWAYS the
 * request principal (`requirePrincipal`) — never a client-supplied id (FR-028) — so a member can read
 * and mutate only their own notifications (FR-023) and only within their workspace (FR-027). Bad input
 * is a typed validation error, never a 500 (FR-022).
 *
 * NOTE: subscribe/unsubscribe (the follow surface) is OWNED by Epic 050 and is NOT duplicated here
 * (T046). This module adds only a per-node notification mute toggle for a node the principal follows.
 */

export interface NotificationRouteDeps {
  service: NotificationService;
  graph: GraphService;
}

const VALID_CHANNELS: readonly Channel[] = ['in_app', 'email', 'push'];

/** Project a stored notification row to the wire shape (recipient-safe; no cross-user fields leak). */
function toWire(n: NotificationRow) {
  return {
    id: n.id,
    actorId: n.actorId,
    kind: n.kind,
    importance: n.importance,
    channel: n.channel,
    status: n.status,
    action: n.action,
    scheduledFor: n.scheduledFor,
    reasons: n.reasons,
    summary: n.summary,
    sourceId: n.sourceId,
    created: n.created,
    updated: n.updated,
  };
}

function prefsToWire(p: PreferencesRow) {
  return {
    quietStartHour: p.quietStartHour,
    quietEndHour: p.quietEndHour,
    digestHour: p.digestHour,
    urgentBypass: p.urgentBypass,
    categoryChannels: p.categoryChannels,
  };
}

/** Validate an optional UTC hour (0..23) or null; throws a typed error (never a 500). */
function validateHour(name: string, value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 23) {
    throw new ValidationFailedError(`${name} must be an integer hour 0..23`, { field: name, value });
  }
  return value;
}

function validateCategoryChannels(value: unknown): Record<string, Channel[]> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ValidationFailedError('categoryChannels must be an object', { field: 'categoryChannels' });
  }
  const out: Record<string, Channel[]> = {};
  for (const [category, channels] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(channels) || !channels.every((c) => VALID_CHANNELS.includes(c as Channel))) {
      throw new ValidationFailedError(`categoryChannels.${category} must be an array of valid channels`, {
        field: `categoryChannels.${category}`,
      });
    }
    out[category] = channels as Channel[];
  }
  return out;
}

export function registerNotificationRoutes(app: FastifyInstance, deps: NotificationRouteDeps): void {
  const { service, graph } = deps;
  const policy = new PolicyService();

  // GET /v1/notifications — the recipient's own inbox, newest-first, ?status=unread, paginated.
  app.get('/v1/notifications', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const q = req.query as { status?: string; limit?: string; offset?: string };
    const unreadOnly = q.status === 'unread';
    const limit = Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 200);
    const offset = Math.max(Number(q.offset ?? 0) || 0, 0);
    const rows = await service.list(p.workspaceId, p.accountId, { unreadOnly, limit, offset });
    return envelope(rows.map(toWire), { limit, offset, count: rows.length });
  });

  // GET /v1/notifications/unread-count — the recipient's unread badge count.
  app.get('/v1/notifications/unread-count', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const count = await service.unreadCount(p.workspaceId, p.accountId);
    return envelope({ count });
  });

  // GET /v1/notifications/preferences — the recipient's prefs (defaults when none persisted).
  app.get('/v1/notifications/preferences', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const prefs = await service.getPreferences(p.workspaceId, p.accountId);
    return envelope(prefsToWire(prefs));
  });

  // PATCH /v1/notifications/preferences — set quiet hours / digest / urgent-bypass / channels.
  app.patch('/v1/notifications/preferences', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const body = (req.body ?? {}) as Record<string, unknown>;
    // Validate BEFORE any write so an invalid field never partially persists (FR-022/027, US4-3).
    const quietStartHour = validateHour('quietStartHour', body['quietStartHour']);
    const quietEndHour = validateHour('quietEndHour', body['quietEndHour']);
    const digestHour = validateHour('digestHour', body['digestHour']);
    let urgentBypass: boolean | undefined;
    if (body['urgentBypass'] !== undefined) {
      if (typeof body['urgentBypass'] !== 'boolean') {
        throw new ValidationFailedError('urgentBypass must be a boolean', { field: 'urgentBypass' });
      }
      urgentBypass = body['urgentBypass'];
    }
    const categoryChannels = validateCategoryChannels(body['categoryChannels']);

    const next = await service.updatePreferences(p.workspaceId, p.accountId, {
      ...(quietStartHour !== undefined ? { quietStartHour } : {}),
      ...(quietEndHour !== undefined ? { quietEndHour } : {}),
      ...(digestHour !== undefined ? { digestHour } : {}),
      ...(urgentBypass !== undefined ? { urgentBypass } : {}),
      ...(categoryChannels !== undefined ? { categoryChannels } : {}),
    });
    return envelope(prefsToWire(next));
  });

  // POST /v1/notifications/:id/read — mark one of the recipient's notifications read (idempotent).
  app.post('/v1/notifications/:id/read', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const { id } = req.params as { id: string };
    const updated = await service.markRead(p.workspaceId, p.accountId, id);
    if (!updated) {
      // Not the recipient's notification / does not exist / wrong workspace → typed 404, never a leak.
      throw new NotFoundError(`Notification ${id} not found`, { id });
    }
    return envelope(toWire(updated));
  });

  // POST /v1/notifications/read-all — mark all of the recipient's unread notifications read.
  app.post('/v1/notifications/read-all', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const changed = await service.markAllRead(p.workspaceId, p.accountId);
    return envelope({ changed });
  });

  // PATCH /v1/nodes/:id/notification-preference — per-node mute toggle for a node the principal
  // already FOLLOWS (T046). The follow/unfollow surface is owned by Epic 050 and is NOT duplicated.
  // Refuses a node the principal cannot read (FR-013/023, US5-4/5). Stored as a category override
  // keyed by the node id so routing for that node honors it on the next event.
  app.patch('/v1/nodes/:id/notification-preference', async (req) => {
    const p = requirePrincipal(req);
    authorize(p, 'node:read');
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { muted?: unknown };
    if (typeof body.muted !== 'boolean') {
      throw new ValidationFailedError('muted must be a boolean', { field: 'muted' });
    }
    // A member may only set a notification preference on a node they can READ (FR-013/023, US5-5).
    // getNode throws NotFound for a missing / cross-workspace node; canReadNode enforces role-based
    // read (a guest cannot read → ForbiddenError, never a 500).
    const node = await graph.getNode(p.workspaceId, id);
    if (!policy.canReadNode(policyPrincipal(p), { id: node.id, workspaceId: node.workspaceId })) {
      throw new ForbiddenError('You may not set notifications on a node you cannot read', { node: id });
    }

    const prefs = await service.getPreferences(p.workspaceId, p.accountId);
    const categoryChannels = { ...prefs.categoryChannels };
    const muteKey = `node:${id}`;
    if (body.muted) categoryChannels[muteKey] = [];
    else delete categoryChannels[muteKey];
    const next = await service.updatePreferences(p.workspaceId, p.accountId, { categoryChannels });
    return envelope({ nodeId: id, muted: body.muted, categoryChannels: next.categoryChannels });
  });
}
