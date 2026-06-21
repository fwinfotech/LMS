import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { LobbyEvents } from '../audit/lobby-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { LOBBY_REALTIME_PORT, type LobbyRealtimePort } from './lobby-realtime.port.js';

/**
 * T075 — idle/stale-waiting cleanup (R12, Article X, FR-005). Every minute:
 * claim WAITING rows whose `lastSeenAt` is older than `LOBBY_WAITING_IDLE_SEC`
 * with FOR UPDATE SKIP LOCKED, transition each WAITING → LEFT via a GUARDED
 * updateMany(where state='WAITING') — the guard makes the sweep exactly-once
 * under duplicate ticks/restarts. Each sweep emits `lobby.left` (SYSTEM) and a
 * realtime `arrivalLeft` delta, and logs a per-run heartbeat so a missed tick
 * is detectable.
 */
@Injectable()
export class LobbyIdleSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
    @Inject(LOBBY_REALTIME_PORT) private readonly realtime: LobbyRealtimePort,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<number> {
    const ranAt = new Date();
    const cutoff = new Date(ranAt.getTime() - this.env.lobbyWaitingIdleSec * 1000);
    const runCorrelationId = correlationId();

    const swept = await this.prisma.$transaction(async (tx) => {
      const stale = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "LobbyArrival"
          WHERE "state" = 'WAITING' AND "lastSeenAt" < ${cutoff}
          FOR UPDATE SKIP LOCKED`,
      );
      const left: { id: string; meetingId: string }[] = [];
      for (const { id } of stale) {
        const row = await tx.lobbyArrival.findUnique({ where: { id } });
        if (row === null) continue;
        const result = await tx.lobbyArrival.updateMany({
          where: { id, state: 'WAITING' },
          data: { state: 'LEFT', leftAt: ranAt },
        });
        if (result.count !== 1) continue; // someone else handled it
        await this.audit.record(
          LobbyEvents.left({
            organizationId: row.organizationId,
            actor: { actorType: 'SYSTEM' },
            arrivalId: row.id,
            reason: 'idle_swept',
            correlationId: runCorrelationId,
          }),
          tx,
        );
        left.push({ id: row.id, meetingId: row.meetingId });
      }
      return left;
    });

    for (const arrival of swept) {
      this.realtime.arrivalLeft(arrival.meetingId, arrival.id);
    }

    this.logger.log(
      {
        sweeper: 'lobby-idle',
        ranAt: ranAt.toISOString(),
        arrivalsSwept: swept.length,
      },
      'sweeper heartbeat',
    );
    return swept.length;
  }
}
