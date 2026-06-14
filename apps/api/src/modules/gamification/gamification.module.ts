import { Controller, Get, Inject, Injectable, Module, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient, Prisma } from '@repo/database';
import type { IdGenerator } from '@repo/shared-kernel';

import { ID_GENERATOR } from '../../common/tokens';
import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';

const db = () => getClient('primary');

const POINTS = { lesson_completed: 10, certificate_issued: 100, course_completed: 50 } as const;
type SourceType = keyof typeof POINTS;

/** Gamification (024). Idempotent points/badges keyed on the source event; org-scoped leaderboard. */
@Injectable()
export class GamificationService {
  constructor(@Inject(ID_GENERATOR) private readonly ids: IdGenerator) {}

  /** Idempotent: a given (learner, sourceType, sourceId) is awarded at most once (no duplicate points). */
  async award(input: {
    tenantId: string;
    learnerId: string;
    sourceType: SourceType;
    sourceId: string;
    badge?: string;
  }): Promise<void> {
    try {
      await db().gamificationAward.create({
        data: {
          id: this.ids.uuid(),
          tenantId: input.tenantId,
          learnerId: input.learnerId,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          points: POINTS[input.sourceType],
          badge: input.badge ?? null,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // already awarded
      throw e;
    }
  }

  async myStats(actor: Principal) {
    const rows = await db().gamificationAward.findMany({
      where: { tenantId: actor.tenantId, learnerId: actor.accountId },
      select: { points: true, badge: true },
    });
    const points = rows.reduce((sum, r) => sum + r.points, 0);
    const badges = [...new Set(rows.flatMap((r) => (r.badge !== null ? [r.badge] : [])))];
    return { points, badges, awards: rows.length };
  }

  async leaderboard(actor: Principal) {
    const grouped = await db().gamificationAward.groupBy({
      by: ['learnerId'],
      where: { tenantId: actor.tenantId },
      _sum: { points: true },
      orderBy: { _sum: { points: 'desc' } },
      take: 20,
    });
    return grouped.map((g, i) => ({
      rank: i + 1,
      learnerId: g.learnerId,
      points: g._sum.points ?? 0,
    }));
  }
}

@ApiTags('gamification')
@Controller({ path: 'gamification', version: '1' })
@UseGuards(JwtAuthGuard)
class GamificationController {
  constructor(private readonly gamification: GamificationService) {}

  @Get('me')
  me(@CurrentUser() user: Principal) {
    return this.gamification.myStats(user);
  }

  @Get('leaderboard')
  leaderboard(@CurrentUser() user: Principal) {
    return this.gamification.leaderboard(user);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [GamificationController],
  providers: [GamificationService],
  exports: [GamificationService], // the worker's outbox subscriber awards via this (follow-up)
})
export class GamificationModule {}
