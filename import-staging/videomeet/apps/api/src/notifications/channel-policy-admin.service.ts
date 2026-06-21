import { HttpStatus, Injectable } from '@nestjs/common';
import { correlationId } from '@repo/shared';
import { AppException } from '../common/app.exception.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  ChannelPolicyDto,
  UpdateChannelPolicyDto,
} from './dto/channel-policy.dto.js';
import { NOTIFICATION_CHANNELS } from './dto/notification-log.dto.js';
import { NOTIFICATION_KINDS } from './dto/notification-template.dto.js';

/**
 * Feature 025 — the per-org channel-policy admin surface (REQUEST-scoped via
 * TenantPrismaService). GET returns the stored kind → channels map (+ the EMAIL-only safe
 * default note); PUT validates each kind + channel value against the enums and upserts the
 * 1:1 OrgChannelPolicy. EMAIL is implicit (always delivered) — the map adds SMS/WHATSAPP on
 * top, so a kind may list `["SMS"]` and EMAIL still fires. A channel-policy config write is
 * NOT audited tonight (recorded follow-up); the contact opt-in/out IS audited.
 */
@Injectable()
export class ChannelPolicyAdminService {
  constructor(private readonly tenantPrisma: TenantPrismaService) {}

  async get(): Promise<ChannelPolicyDto> {
    const row = await this.tenantPrisma.tenant.orgChannelPolicy.findUnique({
      where: { organizationId: this.tenantPrisma.organizationId },
      select: { channelsByKind: true },
    });
    return {
      channelsByKind: normalizeMap(row?.channelsByKind),
      defaultChannels: ['EMAIL'],
    };
  }

  async update(
    dto: UpdateChannelPolicyDto,
    actorAccountId: string,
  ): Promise<ChannelPolicyDto> {
    const validated = this.validate(dto.channelsByKind);
    const orgId = this.tenantPrisma.organizationId;
    await this.tenantPrisma.tenant.orgChannelPolicy.upsert({
      where: { organizationId: orgId },
      create: {
        organizationId: orgId,
        channelsByKind: validated,
        createdByAccountId: actorAccountId,
        correlationId: correlationId(),
      },
      update: { channelsByKind: validated },
    });
    return { channelsByKind: validated, defaultChannels: ['EMAIL'] };
  }

  /** Validate every kind key + channel value; return a clean, deterministic map. */
  private validate(map: Record<string, string[]>): Record<string, string[]> {
    const knownKinds = new Set<string>(NOTIFICATION_KINDS);
    const knownChannels = new Set<string>(NOTIFICATION_CHANNELS);
    const out: Record<string, string[]> = {};
    for (const [kind, channels] of Object.entries(map)) {
      if (!knownKinds.has(kind)) {
        throw this.invalid(`unknown notification kind: ${kind}`);
      }
      if (!Array.isArray(channels)) {
        throw this.invalid(`channels for ${kind} must be an array`);
      }
      const cleaned: string[] = [];
      for (const channel of channels) {
        if (typeof channel !== 'string' || !knownChannels.has(channel)) {
          throw this.invalid(`unknown channel for ${kind}: ${String(channel)}`);
        }
        if (!cleaned.includes(channel)) cleaned.push(channel);
      }
      out[kind] = cleaned;
    }
    return out;
  }

  private invalid(message: string): AppException {
    return new AppException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'RECIPIENT_CONTACT_INVALID',
      message,
    );
  }
}

/** Defensively coerce the stored JSON to a `{ kind: string[] }` map. */
function normalizeMap(raw: unknown): Record<string, string[]> {
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, string[]> = {};
  for (const [kind, channels] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(channels)) {
      out[kind] = channels.filter((c): c is string => typeof c === 'string');
    }
  }
  return out;
}
