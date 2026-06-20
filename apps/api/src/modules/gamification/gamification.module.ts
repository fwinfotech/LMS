import {
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  type OnModuleInit,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../common/tokens';
import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { GamificationSubjectDataAdapter } from './infrastructure/gamification-subject-data.adapter';

const db = () => getClient('primary');

const POINTS = { lesson_completed: 10, certificate_issued: 100, course_completed: 50 } as const;
type SourceType = keyof typeof POINTS;

/** Gamification (024). Idempotent points/badges keyed on the source event; org-scoped leaderboard. */
@Injectable()
export class GamificationService {
  constructor(
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Idempotent: a given (learner, sourceType, sourceId) is awarded at most once (no duplicate points). */
  async award(input: {
    tenantId: string;
    learnerId: string;
    sourceType: SourceType;
    sourceId: string;
    badge?: string;
  }): Promise<void> {
    const id = this.ids.uuid();
    try {
      // 033: the badge award and its BadgeAwarded outbox event are written in one transaction, so the
      // single-owner notifications subscriber can fan out the `badges` (optional) notification (Art. XIV).
      // No business-logic change — points/idempotency are unchanged; the event is emitted only when a badge
      // is actually awarded, within the same tx (a duplicate award throws P2002 and emits nothing).
      await db().$transaction(async (tx) => {
        await tx.gamificationAward.create({
          data: {
            id,
            tenantId: input.tenantId,
            learnerId: input.learnerId,
            sourceType: input.sourceType,
            sourceId: input.sourceId,
            points: POINTS[input.sourceType],
            badge: input.badge ?? null,
          },
        });
        if (input.badge !== undefined && input.badge !== '') {
          await appendToOutbox(
            tx,
            {
              name: 'BadgeAwarded',
              occurredAt: this.clock.now(),
              tenantId: input.tenantId,
              payload: {
                learnerId: input.learnerId,
                badge: input.badge,
                sourceType: input.sourceType,
                sourceId: input.sourceId,
              },
            },
            { aggregateType: 'GamificationAward', aggregateId: id, tenantId: input.tenantId },
          );
        }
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
  // ConsentModule → SubjectDataRegistry (037: register the gamification PII provider/eraser).
  imports: [AuthModule, ConsentModule],
  controllers: [GamificationController],
  providers: [GamificationService, GamificationSubjectDataAdapter],
  exports: [GamificationService], // the worker's outbox subscriber awards via this (follow-up)
})
export class GamificationModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly adapter: GamificationSubjectDataAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.adapter);
    this.registry.registerEraser(this.adapter);
  }
}
