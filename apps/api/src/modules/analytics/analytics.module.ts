import { Controller, Get, Header, Injectable, Module, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient } from '@repo/database';
import { ForbiddenError } from '@repo/shared-kernel';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { atLeast } from '../auth/domain/role';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { toCsv } from './domain/csv';

// Heavy reporting runs on the read replica (falls back to primary when unset) so it never contends
// with the transactional path (Art. IX/VII). Read-only aggregates only.
const ro = () => getClient('replica');

export interface EnrollmentTrendPoint {
  readonly day: string;
  readonly enrollments: number;
}
export interface CourseCompletion {
  readonly courseId: string;
  readonly title: string;
  readonly enrolled: number;
  readonly completed: number;
  readonly completionRate: number;
}

/**
 * Analytics & reporting (027, Art. IX/VII/XIII). Tenant-scoped, role-gated aggregates over the read
 * replica: enrollment trends, completion/cohort summaries, role distribution, and a platform-health
 * view fed by the async operational signals. Instructors see only their own courses; admins see the
 * whole org; platform health is super-admin only.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly policy: PolicyService) {}

  /** New enrollments per day over the trailing window. Instructors are scoped to courses they own. */
  async enrollmentTrends(actor: Principal, days = 30): Promise<EnrollmentTrendPoint[]> {
    this.assertStaff(actor);
    const window = Math.min(Math.max(days, 1), 365);
    const ownerFilter = this.ownerScope(actor, 3); // $1 tenant, $2 window, $3 owner
    const rows = await ro().$queryRawUnsafe<Array<{ day: Date; enrollments: bigint }>>(
      `SELECT date_trunc('day', e.enrolled_at) AS day, COUNT(*)::bigint AS enrollments
         FROM "enrollment" e
         JOIN "course" c ON c.id = e.course_id
        WHERE e.tenant_id = $1
          AND e.enrolled_at >= now() - ($2 || ' days')::interval
          ${ownerFilter.clause}
        GROUP BY 1 ORDER BY 1`,
      actor.tenantId,
      String(window),
      ...ownerFilter.params,
    );
    return rows.map((r) => ({
      day: r.day.toISOString().slice(0, 10),
      enrollments: Number(r.enrollments),
    }));
  }

  /** Per-course enrolled vs completed (cohort completion). Instructors scoped to their own courses. */
  async completionSummary(actor: Principal): Promise<CourseCompletion[]> {
    this.assertStaff(actor);
    const ownerFilter = this.ownerScope(actor, 2); // $1 tenant, $2 owner
    const rows = await ro().$queryRawUnsafe<
      Array<{ course_id: string; title: string; enrolled: bigint; completed: bigint }>
    >(
      `SELECT c.id AS course_id, c.title,
              COUNT(DISTINCT e.learner_id)::bigint AS enrolled,
              COUNT(DISTINCT comp.learner_id)::bigint AS completed
         FROM "course" c
         LEFT JOIN "enrollment" e ON e.course_id = c.id AND e.tenant_id = c.tenant_id
         LEFT JOIN (
           SELECT lc.learner_id, l.course_id
             FROM "lesson_completion" lc
             JOIN "lesson" l ON l.id = lc.lesson_id
         ) comp ON comp.course_id = c.id AND comp.learner_id = e.learner_id
        WHERE c.tenant_id = $1 AND c.deleted_at IS NULL
          ${ownerFilter.clause}
        GROUP BY c.id, c.title ORDER BY c.title`,
      actor.tenantId,
      ...ownerFilter.params,
    );
    return rows.map((r) => {
      const enrolled = Number(r.enrolled);
      const completed = Number(r.completed);
      return {
        courseId: r.course_id,
        title: r.title,
        enrolled,
        completed,
        completionRate: enrolled === 0 ? 0 : Math.round((completed / enrolled) * 100),
      };
    });
  }

  /** Count of accounts by role across the org (admin only). */
  async roleDistribution(actor: Principal): Promise<Record<string, number>> {
    this.assertAdmin(actor);
    const rows = await ro().$queryRawUnsafe<Array<{ role: string; count: bigint }>>(
      `SELECT role, COUNT(*)::bigint AS count FROM "accounts"
        WHERE tenant_id = $1 AND deleted_at IS NULL GROUP BY role`,
      actor.tenantId,
    );
    return Object.fromEntries(rows.map((r) => [r.role, Number(r.count)]));
  }

  /** Async-backbone operational signals (Art. XIII). Platform-administrator only — global in scope. */
  async platformHealth(actor: Principal): Promise<Record<string, number>> {
    if (actor.role !== 'super_admin') {
      throw new ForbiddenError('Platform health is a platform-administrator view');
    }
    const rows = await ro().$queryRawUnsafe<Array<{ metric: string; value: bigint }>>(
      `SELECT 'outbox_pending' AS metric, COUNT(*)::bigint AS value FROM "outbox_event" WHERE status = 'pending'
       UNION ALL SELECT 'outbox_failed', COUNT(*)::bigint FROM "outbox_event" WHERE status = 'failed'
       UNION ALL SELECT 'outbox_dead', COUNT(*)::bigint FROM "outbox_event" WHERE status = 'dead'
       UNION ALL SELECT 'messages_processed', COUNT(*)::bigint FROM "processed_message"`,
    );
    return Object.fromEntries(rows.map((r) => [r.metric, Number(r.value)]));
  }

  /** Completion summary as a CSV document (report export). */
  async completionCsv(actor: Principal): Promise<string> {
    const rows = await this.completionSummary(actor);
    return toCsv(['courseId', 'title', 'enrolled', 'completed', 'completionRate'], rows);
  }

  /** Instructors are scoped to courses they own; admins+ see the whole org. `pos` = the bind index. */
  private ownerScope(actor: Principal, pos: number): { clause: string; params: string[] } {
    if (actor.role === 'instructor')
      return { clause: `AND c.owner_id = $${pos}`, params: [actor.accountId] };
    return { clause: '', params: [] };
  }

  private assertStaff(actor: Principal): void {
    if (!atLeast(actor.role, 'instructor'))
      throw new ForbiddenError('Analytics require an instructor or admin');
  }
  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('This report requires an administrator');
    }
  }
}

@ApiTags('analytics')
@Controller({ path: 'analytics', version: '1' })
@UseGuards(JwtAuthGuard)
class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('enrollment-trends')
  trends(@CurrentUser() user: Principal, @Query('days') days?: string) {
    return this.analytics.enrollmentTrends(user, days ? Number(days) : undefined);
  }

  @Get('completion')
  completion(@CurrentUser() user: Principal) {
    return this.analytics.completionSummary(user);
  }

  @Get('role-distribution')
  roles(@CurrentUser() user: Principal) {
    return this.analytics.roleDistribution(user);
  }

  @Get('platform-health')
  health(@CurrentUser() user: Principal) {
    return this.analytics.platformHealth(user);
  }

  @Get('completion.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  completionCsv(@CurrentUser() user: Principal) {
    return this.analytics.completionCsv(user);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
