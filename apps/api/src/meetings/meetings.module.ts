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
import { TemplatesModule } from '../templates/templates.module.js';

/**
 * T024 — MeetingsModule (feature 002). Controllers thin; request-scoped
 * services hold business logic + audit; ports with default adapters for the
 * cross-feature seams (plan limits 015, notification 016); sweepers for
 * server-authoritative materialization + reminder firing (Article X). RbacModule
 * provides the request-scoped TenantPrismaService; AuthModule provides TokenService.
 *
 * Feature 011 (T025) — the MEETING_TEMPLATE_PORT binding is repointed from 002's
 * NoTemplateAdapter to the templates-owned MeetingTemplateResolver by importing
 * TemplatesModule (which exports the bound MEETING_TEMPLATE_PORT). The
 * MeetingTemplatePort interface + meetings.service.ts are UNCHANGED (it already
 * calls resolve() + spreads the result into appliedTemplateConfig — the
 * FILE_LINK_PORT precedent, Article XI). NoTemplateAdapter stays in the codebase as
 * the documented safe default (the resolver's null path returns PLAIN_ORG_DEFAULTS);
 * the binding simply no longer points at it. TemplatesModule imports only
 * Auth/Rbac/Audit, so this is acyclic.
 */
@Module({
  imports: [RbacModule, AuthModule, TemplatesModule],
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
    // Feature 011 (T025): MEETING_TEMPLATE_PORT is provided by the imported
    // TemplatesModule (bound to MeetingTemplateResolver) — no local binding.
  ],
  exports: [MeetingsService, JoinLinksService, RemindersService],
})
export class MeetingsModule {}
