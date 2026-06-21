import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { BreachController } from './breach.controller.js';
import { BreachService } from './breach.service.js';
import { BreachCohortService } from './breach-cohort.service.js';
import { BreachNotificationDispatcher } from './breach-notification.dispatcher.js';

/**
 * Feature 022 — the personal-data breach-notification workflow (DPDP s.8(6)). A SIBLING
 * org-admin module: it OWNS the breach-incident lifecycle + the append-only evidence
 * ledger and consumes the FROZEN seams UNCHANGED — the 016 NotificationDeliveryService +
 * NotificationRecipientsService (NotificationsModule), the 009 AuditRecorder (AuditModule),
 * and the @OrgScoped/@RequirePermission gate (RbacModule + AuthModule).
 *
 * Nothing imports BreachModule, so the import graph stays acyclic (the integrations/rights
 * precedent). The breach services are SINGLETONS (the dispatcher is a singleton collaborator
 * that cannot consume the request-scoped TenantPrismaService), so each scopes by
 * organizationId explicitly via the raw PRISMA client.
 */
@Module({
  imports: [AuthModule, RbacModule, AuditModule, NotificationsModule],
  controllers: [BreachController],
  providers: [BreachService, BreachCohortService, BreachNotificationDispatcher],
})
export class BreachModule {}
