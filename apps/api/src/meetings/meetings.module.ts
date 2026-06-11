import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { CalendarController } from './calendar.controller.js';
import { CalendarService } from './calendar.service.js';
import { DelegationsController } from './delegations.controller.js';
import { DelegationsService } from './delegations.service.js';
import { JoinController } from './join.controller.js';
import { JoinLinksController } from './join-links.controller.js';
import { JoinLinksService } from './join-links.service.js';
import { MaterializationSweeper } from './materialization.sweeper.js';
import { MeetingsController } from './meetings.controller.js';
import { MeetingsService } from './meetings.service.js';
import {
  MEETING_TEMPLATE_PORT,
  NoTemplateAdapter,
} from './meeting-template.port.js';
import {
  LoggingNotificationAdapter,
  NOTIFICATION_PORT,
} from './notification.port.js';
import { OccurrencesController } from './occurrences.controller.js';
import { OccurrencesService } from './occurrences.service.js';
import {
  PLAN_LIMITS_PORT,
  UnlimitedPlanLimitsAdapter,
} from './plan-limits.port.js';
import { RecurrenceService } from './recurrence.service.js';
import { ReminderSweeper } from './reminder.sweeper.js';
import { RemindersController } from './reminders.controller.js';
import { RemindersService } from './reminders.service.js';

/**
 * T024 — MeetingsModule (feature 002). Controllers thin; request-scoped
 * services hold business logic + audit; ports with default adapters for the
 * cross-feature seams (plan limits 015, notification 016, template 011);
 * sweepers for server-authoritative materialization + reminder firing
 * (Article X). RbacModule provides the request-scoped TenantPrismaService;
 * AuthModule provides TokenService.
 */
@Module({
  imports: [RbacModule, AuthModule],
  controllers: [
    MeetingsController,
    OccurrencesController,
    JoinLinksController,
    JoinController,
    DelegationsController,
    RemindersController,
    CalendarController,
  ],
  providers: [
    MeetingsService,
    OccurrencesService,
    DelegationsService,
    RecurrenceService,
    JoinLinksService,
    RemindersService,
    CalendarService,
    MaterializationSweeper,
    ReminderSweeper,
    { provide: PLAN_LIMITS_PORT, useClass: UnlimitedPlanLimitsAdapter },
    { provide: NOTIFICATION_PORT, useClass: LoggingNotificationAdapter },
    { provide: MEETING_TEMPLATE_PORT, useClass: NoTemplateAdapter },
  ],
  exports: [MeetingsService, JoinLinksService, RemindersService],
})
export class MeetingsModule {}
