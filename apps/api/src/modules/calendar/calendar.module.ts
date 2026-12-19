import {
  Controller,
  Get,
  Header,
  Injectable,
  Module,
  type OnModuleInit,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient } from '@repo/database';

import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { EnrollmentsService } from '../enrollments/application/enrollments.service';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { CalendarSubjectDataAdapter } from './infrastructure/calendar-subject-data.adapter';

const db = () => getClient('primary');

export interface CalendarEvent {
  id: string;
  // 043 widens the union: a live class session surfaces as a `live_session` event alongside deadlines.
  type: 'assessment_due' | 'live_session';
  title: string;
  // The event's instant (ISO-8601 UTC), rendered in the viewer's tz client-side. For an assessment this
  // is its due date; for a live session it carries the session's `startAt`.
  dueAt: string;
  courseId: string;
}

const icsStamp = (iso: string): string => `${iso.replace(/[-:]/g, '').split('.')[0]}Z`;

/** Calendar (023). Aggregates due-dates from the learner's enrolled courses; UTC stored, tz-rendered. */
@Injectable()
export class CalendarService {
  constructor(private readonly enrollments: EnrollmentsService) {}

  async upcoming(actor: Principal): Promise<CalendarEvent[]> {
    const courseIds = (await this.enrollments.listMine(actor)).map((e) => e.courseId);
    if (courseIds.length === 0) return [];
    const [assessments, liveSessions] = await Promise.all([
      db().assessment.findMany({
        where: {
          tenantId: actor.tenantId,
          courseId: { in: courseIds },
          published: true,
          dueAt: { not: null },
          deletedAt: null,
        },
        select: { id: true, title: true, dueAt: true, courseId: true },
      }),
      // 043: surface the learner's enrolled-course live sessions (excluding cancelled), live-read so a
      // reschedule/cancel reflects immediately with no projection (INV-8). startAt carries the instant.
      db().liveSession.findMany({
        where: {
          tenantId: actor.tenantId,
          courseId: { in: courseIds },
          state: { not: 'cancelled' },
          deletedAt: null,
        },
        select: { id: true, title: true, startAt: true, courseId: true },
      }),
    ]);
    const events: CalendarEvent[] = [
      ...assessments.map(
        (r): CalendarEvent => ({
          id: r.id,
          type: 'assessment_due',
          title: r.title,
          dueAt: r.dueAt!.toISOString(),
          courseId: r.courseId,
        }),
      ),
      ...liveSessions.map(
        (r): CalendarEvent => ({
          id: r.id,
          type: 'live_session',
          title: r.title,
          dueAt: r.startAt.toISOString(),
          courseId: r.courseId,
        }),
      ),
    ];
    return events.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  }

  async ics(actor: Principal): Promise<string> {
    const events = await this.upcoming(actor);
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Femto LMS//Calendar//EN'];
    for (const e of events) {
      lines.push(
        'BEGIN:VEVENT',
        `UID:${e.id}@lumen`,
        `DTSTART:${icsStamp(e.dueAt)}`,
        `SUMMARY:${e.title.replace(/[\r\n,;]/g, ' ')}`,
        'END:VEVENT',
      );
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }
}

@ApiTags('calendar')
@Controller({ path: 'calendar', version: '1' })
@UseGuards(JwtAuthGuard)
class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get()
  upcoming(@CurrentUser() user: Principal) {
    return this.calendar.upcoming(user);
  }

  @Get('ics')
  @Header('Content-Type', 'text/calendar; charset=utf-8')
  ics(@CurrentUser() user: Principal) {
    return this.calendar.ics(user);
  }
}

@Module({
  // ConsentModule → SubjectDataRegistry (037: register the calendar PII provider/eraser).
  imports: [AuthModule, EnrollmentsModule, ConsentModule],
  controllers: [CalendarController],
  providers: [CalendarService, CalendarSubjectDataAdapter],
  exports: [CalendarService],
})
export class CalendarModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly adapter: CalendarSubjectDataAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.adapter);
    this.registry.registerEraser(this.adapter);
  }
}
