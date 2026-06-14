import { Controller, Get, Header, Injectable, Module, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient } from '@repo/database';

import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { EnrollmentsService } from '../enrollments/application/enrollments.service';
import { EnrollmentsModule } from '../enrollments/enrollments.module';

const db = () => getClient('primary');

export interface CalendarEvent {
  id: string;
  type: 'assessment_due';
  title: string;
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
    const rows = await db().assessment.findMany({
      where: {
        tenantId: actor.tenantId,
        courseId: { in: courseIds },
        published: true,
        dueAt: { not: null },
        deletedAt: null,
      },
      select: { id: true, title: true, dueAt: true, courseId: true },
    });
    return rows
      .map(
        (r): CalendarEvent => ({
          id: r.id,
          type: 'assessment_due',
          title: r.title,
          dueAt: r.dueAt!.toISOString(),
          courseId: r.courseId,
        }),
      )
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  }

  async ics(actor: Principal): Promise<string> {
    const events = await this.upcoming(actor);
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lumen LMS//Calendar//EN'];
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
  imports: [AuthModule, EnrollmentsModule],
  controllers: [CalendarController],
  providers: [CalendarService],
  exports: [CalendarService],
})
export class CalendarModule {}
