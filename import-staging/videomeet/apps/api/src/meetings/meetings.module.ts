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
import { UnlimitedPlanLimitsAdapter } from './plan-limits.port.js';
import { RecurrenceService } from './recurrence.service.js';
import { ReminderSweeper } from './reminder.sweeper.js';
import { RemindersController } from './reminders.controller.js';
import { RemindersService } from './reminders.service.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { EmailNotificationAdapter } from '../notifications/adapters/email-notification.adapter.js';
import { IntegrationsModule } from '../integrations/integrations.module.js';
import { CALENDAR_SYNC_PORT } from './calendar-sync.port.js';
import { MockCalendarSyncAdapter } from '../integrations/calendar/mock-calendar-sync.adapter.js';
// Feature 028 — meeting access hardening (access/ subfolder; no new module).
import { AccessController } from './access/access.controller.js';
import { HostGrantController } from './access/host-grant.controller.js';
import { PasscodeService } from './access/passcode.service.js';
import { InviteeBindingService } from './access/invitee-binding.service.js';
import { HostGrantService } from './access/host-grant.service.js';
import {
  HOST_ROLE_EFFECT_PORT,
  NoopHostRoleEffectAdapter,
} from './access/host-role-effect.port.js';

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
 *
 * Feature 015 (T036) — the PLAN_LIMITS_PORT binding is repointed from 002's
 * UnlimitedPlanLimitsAdapter to the billing-owned PlanLimitsAdapter by importing
 * BillingModule (which exports the bound PLAN_LIMITS_PORT). The PlanLimitsPort
 * interface + meetings.service.ts are UNCHANGED (it already calls getLimits() —
 * the seam binding swaps only). UnlimitedPlanLimitsAdapter stays as the documented
 * no-plan fallback the billing adapter delegates to. BillingModule imports only
 * Rbac/Auth/Audit, so this is acyclic.
 */
@Module({
  imports: [
    RbacModule,
    AuthModule,
    TemplatesModule,
    BillingModule,
    NotificationsModule,
    // Feature 019 (T046): import IntegrationsModule to rebind CALENDAR_SYNC_PORT to the
    // real MockCalendarSyncAdapter (the 011/015/016 rebinding precedent) and to feed the
    // IntegrationEventBus from the meeting-lifecycle emit points. The CalendarSyncPort
    // INTERFACE + meetings.service / .ics export are UNCHANGED. The import is one-way
    // (MeetingsModule → IntegrationsModule), so the graph stays acyclic.
    IntegrationsModule,
  ],
  controllers: [
    MeetingsController,
    OccurrencesController,
    JoinLinksController,
    JoinController,
    DelegationsController,
    RemindersController,
    CalendarController,
    // Feature 028 — the admin access plane (@OrgScoped) + the @Public in-call host-grant surface.
    AccessController,
    HostGrantController,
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
    // Feature 016 (T027): NOTIFICATION_PORT is rebound from the default
    // LoggingNotificationAdapter to the real EmailNotificationAdapter (provided by the
    // imported NotificationsModule). The reminderDue / meetingCancelled / meetingRescheduled
    // interface is UNCHANGED; the `reminder.fired` audit stays in 002's sweeper.
    // LoggingNotificationAdapter stays as the documented no-op default.
    LoggingNotificationAdapter,
    { provide: NOTIFICATION_PORT, useExisting: EmailNotificationAdapter },
    // Feature 015 (T036): PLAN_LIMITS_PORT is provided by the imported BillingModule
    // (bound to PlanLimitsAdapter) — no local binding. UnlimitedPlanLimitsAdapter stays
    // in the codebase as the documented no-plan fallback the billing adapter delegates to.
    UnlimitedPlanLimitsAdapter,
    // Feature 011 (T025): MEETING_TEMPLATE_PORT is provided by the imported
    // TemplatesModule (bound to MeetingTemplateResolver) — no local binding.
    // Feature 019 (T046): rebind CALENDAR_SYNC_PORT (declared-only/unbound in 002) to the
    // real MockCalendarSyncAdapter the imported IntegrationsModule exports. The port
    // interface is FROZEN — the meeting service reconciles through it via the event bus.
    { provide: CALENDAR_SYNC_PORT, useExisting: MockCalendarSyncAdapter },
    // Feature 028 (T13) — meeting access hardening services + the deferred host-role-effect
    // seam. HostGrantService self-registers as the real HOST_ROLE_PORT delegate in the @Global
    // HostRoleRegistry at onModuleInit (it injects the registry, available globally) — so
    // MeetingsModule does NOT import MediaModule for role data, and the meetings↔media cycle is
    // broken. The HOST_ROLE_EFFECT_PORT live SFU re-grant is the NoopHostRoleEffectAdapter
    // (deferred; flagged follow-up). JOIN_PROOF_PORT is bound in LobbyModule (the re-proof
    // consumer), not here.
    PasscodeService,
    InviteeBindingService,
    HostGrantService,
    { provide: HOST_ROLE_EFFECT_PORT, useClass: NoopHostRoleEffectAdapter },
  ],
  exports: [MeetingsService, JoinLinksService, RemindersService],
})
export class MeetingsModule {}
