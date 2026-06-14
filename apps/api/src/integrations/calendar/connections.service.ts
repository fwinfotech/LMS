import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type CalendarConnection, type PrismaClient } from '@repo/database';
import { AuditRecorder } from '../../audit/audit-recorder.service.js';
import { AppException } from '../../common/app.exception.js';
import type { RequestActor } from '../../common/request-actor.js';
import { PRISMA } from '../../database/database.module.js';
import { TenantPrismaService } from '../../rbac/tenant-prisma.service.js';
import { IntegrationEvents } from '../integration-events.js';
import type {
  CalendarConnectionDto,
  CalendarConnectionListDto,
  ConnectCalendarDto,
} from '../dto/calendar.dto.js';

/**
 * T042 — the calendar connect/disconnect service (feature 019, US3). Enforces one
 * CONNECTED connection per (org, provider) (a second → 409 CALENDAR_ALREADY_CONNECTED,
 * backstopped by the partial unique index). NO live OAuth token is stored (mock/no-live).
 * Each connect/disconnect is audited in-tx; org-scoped. A per-connection inbound HMAC
 * secret is minted at connect (consumed by the US5 inbound boundary; never returned/logged).
 */
@Injectable()
export class ConnectionsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  private toDto(c: CalendarConnection): CalendarConnectionDto {
    return {
      id: c.id,
      provider: c.provider,
      status: c.status,
      accountLabel: c.accountLabel,
      createdAt: c.createdAt.toISOString(),
    };
  }

  async connect(
    orgId: string,
    dto: ConnectCalendarDto,
    actor: RequestActor,
  ): Promise<CalendarConnectionDto> {
    const existing = await this.tenantPrisma.tenant.calendarConnection.findFirst({
      where: { provider: dto.provider, status: 'CONNECTED' },
    });
    if (existing !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CALENDAR_ALREADY_CONNECTED',
        `A ${dto.provider} calendar is already connected`,
      );
    }
    const inboundSecret = `cinb_${randomBytes(32).toString('base64url')}`;

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await this.tenantPrisma.tenant.calendarConnection.create({
          data: {
            organizationId: orgId,
            provider: dto.provider,
            inboundSecret,
            connectedByAccountId: actor.accountId,
            ...(dto.accountLabel !== undefined
              ? { accountLabel: dto.accountLabel }
              : {}),
          },
        });
        await this.audit.record(
          IntegrationEvents.calendarConnected({
            organizationId: orgId,
            actorAccountId: actor.accountId,
            correlationId: actor.correlationId,
            connectionId: row.id,
            provider: row.provider,
          }),
          tx,
        );
        return row;
      });
      return this.toDto(created);
    } catch (error) {
      // The partial unique index backstops a race on the one-CONNECTED invariant.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new AppException(
          HttpStatus.CONFLICT,
          'CALENDAR_ALREADY_CONNECTED',
          `A ${dto.provider} calendar is already connected`,
        );
      }
      throw error;
    }
  }

  async list(orgId: string): Promise<CalendarConnectionListDto> {
    void orgId;
    const rows = await this.tenantPrisma.tenant.calendarConnection.findMany({
      orderBy: [{ createdAt: 'desc' }],
    });
    return { items: rows.map((row) => this.toDto(row)) };
  }

  async disconnect(
    orgId: string,
    id: string,
    actor: RequestActor,
  ): Promise<CalendarConnectionDto> {
    const existing = await this.tenantPrisma.tenant.calendarConnection.findUnique({
      where: { id },
    });
    if (existing === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Connection not found');
    }
    if (existing.status !== 'CONNECTED') {
      throw new AppException(
        HttpStatus.CONFLICT,
        'CALENDAR_NOT_CONNECTED',
        'No connected calendar to disconnect',
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await this.tenantPrisma.tenant.calendarConnection.update({
        where: { id },
        data: { status: 'DISCONNECTED', disconnectedAt: new Date() },
      });
      await this.audit.record(
        IntegrationEvents.calendarDisconnected({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          connectionId: row.id,
        }),
        tx,
      );
      return row;
    });
    return this.toDto(updated);
  }
}
