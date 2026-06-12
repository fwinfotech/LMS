import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import {
  BREAKOUT_ACTIONS,
  CHAT_ACTIONS,
  IDENTITY_ACCESS_ACTIONS,
  LOBBY_ACTIONS,
  MEDIA_ACTIONS,
  MEETING_ACTIONS,
  RECORDING_ACTIONS,
  SCREEN_SHARE_ACTIONS,
  type AuditEventInput,
  type AuditPort,
} from '@repo/shared';
import { PRISMA } from '../database/database.module.js';
import {
  AuditEventsRepository,
  type PrismaLike,
} from './audit-events.repository.js';

const KNOWN_ACTIONS: ReadonlySet<string> = new Set([
  ...IDENTITY_ACCESS_ACTIONS,
  ...MEETING_ACTIONS,
  ...LOBBY_ACTIONS,
  ...MEDIA_ACTIONS,
  ...SCREEN_SHARE_ACTIONS,
  ...CHAT_ACTIONS,
  ...BREAKOUT_ACTIONS,
  ...RECORDING_ACTIONS,
]);

/**
 * FR-043 backstop: payload keys that must never appear in an audit event.
 * The typed constructors already exclude them structurally; this scrub is
 * defense in depth for any future caller.
 */
const FORBIDDEN_KEY = /password|secret|token|recovery|cookie|credential|sessionid/i;

function scrub(
  value: Readonly<Record<string, unknown>> | null | undefined,
): Record<string, unknown> | null {
  if (value === undefined || value === null) return null;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key)) continue;
    out[key] =
      val !== null && typeof val === 'object' && !Array.isArray(val)
        ? scrub(val as Record<string, unknown>)
        : val;
  }
  return out;
}

/**
 * T018 — the single audit recording port (research R10, implements the
 * shared {@link AuditPort}). Joins the caller's transaction when one is
 * passed so the event commits atomically with the state change it records.
 *
 * Org-stamping rule (data-model.md): when `organizationId` is undefined the
 * recorder resolves the actor's ACTIVE membership so member identity events
 * (lockout, password, MFA) land in US7's org-scoped history; it stays null
 * only when no active membership exists.
 */
@Injectable()
export class AuditRecorder implements AuditPort {
  constructor(
    private readonly repository: AuditEventsRepository,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  async record(event: AuditEventInput, tx?: PrismaLike): Promise<void> {
    if (!KNOWN_ACTIONS.has(event.action)) {
      throw new Error(`Unknown audit action: ${event.action}`);
    }

    const client = tx ?? this.prisma;
    let organizationId: string | null;
    if (event.organizationId !== undefined) {
      organizationId = event.organizationId;
    } else if (
      event.actorAccountId !== undefined &&
      event.actorAccountId !== null
    ) {
      const membership = await client.membership.findFirst({
        where: { accountId: event.actorAccountId, status: 'ACTIVE' },
        select: { organizationId: true },
      });
      organizationId = membership?.organizationId ?? null;
    } else {
      organizationId = null;
    }

    await this.repository.create(
      {
        ...event,
        oldValue: scrub(event.oldValue),
        newValue: scrub(event.newValue),
        organizationId,
      },
      tx,
    );
  }
}
