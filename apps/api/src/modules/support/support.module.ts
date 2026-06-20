import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaUserProfileRepository } from '../users/infrastructure/prisma-users.repository';
import { USER_PROFILE_REPOSITORY } from '../users/users.tokens';
import { FeedbackService } from './application/feedback.service';
import { HelpService } from './application/help.service';
import { OnboardingService } from './application/onboarding.service';
import { SupportPolicy } from './application/support.policy';
import { TicketsService } from './application/tickets.service';
import { OnboardingSignalsAdapter } from './infrastructure/onboarding-signals.adapter';
import { PrismaFeedbackRepository } from './infrastructure/prisma-feedback.repository';
import { PrismaHelpArticleRepository } from './infrastructure/prisma-help-article.repository';
import { PrismaOnboardingStateRepository } from './infrastructure/prisma-onboarding-state.repository';
import { PrismaTicketRepository } from './infrastructure/prisma-ticket.repository';
import { SupportNotifier } from './infrastructure/support-notifier';
import { SupportPiiAdapter } from './infrastructure/support-pii.adapter';
import { FeedbackController } from './presentation/feedback.controller';
import { HelpController } from './presentation/help.controller';
import { OnboardingController } from './presentation/onboarding.controller';
import { SupportController } from './presentation/support.controller';
import {
  FEEDBACK_REPOSITORY,
  HELP_ARTICLE_REPOSITORY,
  ONBOARDING_SIGNALS,
  ONBOARDING_STATE_REPOSITORY,
  SUPPORT_NOTIFIER,
  TICKET_REPOSITORY,
} from './support.tokens';

/**
 * Help, Support & Onboarding (054). A new module owning four aggregates: the SIGNED-IN-ONLY help
 * center / FAQ (content, NON_PII), support tickets + admin queue (PII free-text, requester-or-staff
 * scoped, lifecycle-guarded), the FIXED-DEFAULT onboarding checklist (derived-on-read, only dismissal
 * persisted), and a read-only feedback list. A pure PRODUCER against the notification surface (021/033)
 * and audit port (025); onboarding state derives from 010/015/016. On init it registers the support PII
 * provider/eraser into 009's registry under the `user_profile` store (037 coverage).
 */
@Module({
  imports: [AuthModule, NotificationsModule, ConsentModule],
  controllers: [HelpController, SupportController, OnboardingController, FeedbackController],
  providers: [
    HelpService,
    TicketsService,
    OnboardingService,
    FeedbackService,
    SupportPolicy,
    SupportPiiAdapter,
    { provide: HELP_ARTICLE_REPOSITORY, useClass: PrismaHelpArticleRepository },
    { provide: TICKET_REPOSITORY, useClass: PrismaTicketRepository },
    { provide: FEEDBACK_REPOSITORY, useClass: PrismaFeedbackRepository },
    { provide: ONBOARDING_STATE_REPOSITORY, useClass: PrismaOnboardingStateRepository },
    { provide: ONBOARDING_SIGNALS, useClass: OnboardingSignalsAdapter },
    { provide: SUPPORT_NOTIFIER, useClass: SupportNotifier },
    // 010 profile read for onboarding-signal derivation (UsersModule does not export the token).
    { provide: USER_PROFILE_REPOSITORY, useClass: PrismaUserProfileRepository },
  ],
  exports: [HelpService, TicketsService, OnboardingService, FeedbackService],
})
export class SupportModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly supportPii: SupportPiiAdapter,
  ) {}

  // 054→037: register the support PII provider/eraser so export + erasure cover ticket/reply/feedback text.
  onModuleInit(): void {
    this.registry.registerProvider(this.supportPii);
    this.registry.registerEraser(this.supportPii);
  }
}
