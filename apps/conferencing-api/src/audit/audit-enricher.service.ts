import { Inject, Injectable } from '@nestjs/common';
import type { AuditEvent, PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type { AuditEventViewDto } from './dto/audit-events.dto.js';

/**
 * Feature 009 — the single actor/target/erasure resolution used by every read
 * surface (explorer, timeline, evidence pack), so they all render an erased
 * account as "Erased user" with the pseudonymous id (FR-029) and carry the chain
 * `sequence` consistently. Request-scoped (it reads through the tenant client).
 */
@Injectable()
export class AuditEnricher {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  async enrich(events: AuditEvent[]): Promise<AuditEventViewDto[]> {
    const accountIds = new Set<string>();
    const guestIds = new Set<string>();
    const membershipIds = new Set<string>();
    for (const event of events) {
      if (event.actorAccountId !== null) accountIds.add(event.actorAccountId);
      if (event.actorGuestId !== null) guestIds.add(event.actorGuestId);
      if (event.targetType === 'Account' && event.targetId !== null) {
        accountIds.add(event.targetId);
      }
      if (event.targetType === 'Membership' && event.targetId !== null) {
        membershipIds.add(event.targetId);
      }
      if (event.targetType === 'GuestIdentity' && event.targetId !== null) {
        guestIds.add(event.targetId);
      }
    }

    const memberships =
      membershipIds.size > 0
        ? await this.tenantPrisma.tenant.membership.findMany({
            where: { id: { in: [...membershipIds] } },
            select: { id: true, accountId: true },
          })
        : [];
    for (const membership of memberships) accountIds.add(membership.accountId);
    const membershipAccount = new Map(memberships.map((m) => [m.id, m.accountId]));

    const accounts =
      accountIds.size > 0
        ? await this.prisma.account.findMany({
            where: { id: { in: [...accountIds] } },
            select: { id: true, displayName: true, erasedAt: true },
          })
        : [];
    const accountName = new Map(accounts.map((a) => [a.id, a.displayName]));

    const guests =
      guestIds.size > 0
        ? await this.tenantPrisma.tenant.guestIdentity.findMany({
            where: { id: { in: [...guestIds] } },
            select: { id: true, displayName: true },
          })
        : [];
    const guestName = new Map(guests.map((g) => [g.id, g.displayName]));

    return events.map((event) =>
      this.toView(event, {
        accountName,
        guestName,
        membershipAccount,
      }),
    );
  }

  private toView(
    event: AuditEvent,
    maps: {
      accountName: Map<string, string>;
      guestName: Map<string, string>;
      membershipAccount: Map<string, string>;
    },
  ): AuditEventViewDto {
    const { accountName, guestName, membershipAccount } = maps;
    const actor: AuditEventViewDto['actor'] =
      event.actorType === 'GUEST'
        ? {
            type: 'GUEST',
            kind: 'guest',
            ...(event.actorGuestId !== null
              ? {
                  guestId: event.actorGuestId,
                  ...(guestName.has(event.actorGuestId)
                    ? { displayName: guestName.get(event.actorGuestId) as string }
                    : {}),
                }
              : {}),
          }
        : event.actorType === 'SYSTEM'
          ? { type: 'SYSTEM', kind: 'system' }
          : {
              type: 'ACCOUNT',
              kind: 'member',
              ...(event.actorAccountId !== null
                ? {
                    accountId: event.actorAccountId,
                    ...(accountName.has(event.actorAccountId)
                      ? { displayName: accountName.get(event.actorAccountId) as string }
                      : {}),
                  }
                : {}),
            };

    let target: AuditEventViewDto['target'] = null;
    if (event.targetType !== null && event.targetId !== null) {
      const targetAccountId =
        event.targetType === 'Account'
          ? event.targetId
          : (membershipAccount.get(event.targetId) ?? undefined);
      const displayName =
        event.targetType === 'GuestIdentity'
          ? guestName.get(event.targetId)
          : targetAccountId !== undefined
            ? accountName.get(targetAccountId)
            : undefined;
      target = {
        type: event.targetType,
        id: event.targetId,
        ...(targetAccountId !== undefined && event.targetType !== 'Account'
          ? { accountId: targetAccountId }
          : event.targetType === 'Account'
            ? { accountId: event.targetId }
            : {}),
        ...(displayName !== undefined ? { displayName } : {}),
      };
    }

    return {
      id: event.id,
      sequence: event.sequence,
      action: event.action,
      actor,
      target,
      oldValue: (event.oldValue as Record<string, unknown> | null) ?? null,
      newValue: (event.newValue as Record<string, unknown> | null) ?? null,
      correlationId: event.correlationId,
      createdAt: event.createdAt.toISOString(),
    };
  }
}
