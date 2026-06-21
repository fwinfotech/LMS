import { Inject, Injectable } from '@nestjs/common';
import type { NotificationChannel, NotificationKind, PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';

/**
 * Feature 025 — the server-authoritative channel selector for one (org, kind). A SINGLETON
 * injecting the ROOT @Inject(PRISMA) (NOT TenantPrismaService) because it runs inside the
 * singleton, sweeper-driven NotificationDeliveryService graph (request-scope trap avoidance);
 * it scopes by organizationId explicitly (the 016 delivery-adapter split).
 *
 * Reads OrgChannelPolicy.channelsByKind (a `{ "<kind>": ["EMAIL","SMS",…] }` map). An absent
 * policy OR an absent kind ⇒ the EMAIL-only SAFE DEFAULT — a missing policy never silently
 * drops a notification and never enables SMS/WhatsApp without explicit per-kind config.
 */
@Injectable()
export class ChannelPolicyService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** The ordered, de-duplicated channels for (org, kind); EMAIL is always the safe baseline. */
  async selectChannels(input: {
    readonly organizationId: string;
    readonly kind: NotificationKind;
  }): Promise<NotificationChannel[]> {
    const policy = await this.prisma.orgChannelPolicy.findUnique({
      where: { organizationId: input.organizationId },
      select: { channelsByKind: true },
    });
    const configured = this.channelsForKind(policy?.channelsByKind, input.kind);
    // EMAIL is always present (the safe default + the existing delivery path); the policy
    // adds SMS/WHATSAPP on top. De-duplicate while preserving EMAIL-first order.
    const ordered: NotificationChannel[] = ['EMAIL'];
    for (const channel of configured) {
      if (channel !== 'EMAIL' && !ordered.includes(channel)) {
        ordered.push(channel);
      }
    }
    return ordered;
  }

  /** Parse the JSON map defensively → the channels listed for `kind` (else []). */
  private channelsForKind(
    raw: unknown,
    kind: NotificationKind,
  ): NotificationChannel[] {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return [];
    const list = (raw as Record<string, unknown>)[kind];
    if (!Array.isArray(list)) return [];
    const out: NotificationChannel[] = [];
    for (const value of list) {
      if (isNotificationChannel(value)) out.push(value);
    }
    return out;
  }
}

const KNOWN_CHANNELS: ReadonlySet<string> = new Set([
  'EMAIL',
  'SMS',
  'WHATSAPP',
  'PUSH',
]);

function isNotificationChannel(value: unknown): value is NotificationChannel {
  return typeof value === 'string' && KNOWN_CHANNELS.has(value);
}
