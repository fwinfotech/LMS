import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { EntitlementModule } from '../entitlement/entitlement.module';
import { DiscussionSettingsService } from './application/discussion-settings.service';
import { DiscussionsService } from './application/discussions.service';
import { DmContactabilityPolicy } from './application/dm-contactability.policy';
import { MentionParser } from './application/mention-parser';
import { DirectMessagesService } from './direct-messages/application/direct-messages.service';
import { PrismaConversationRepository } from './direct-messages/infrastructure/prisma-conversation.repository';
import { DirectMessagesController } from './direct-messages/presentation/direct-messages.controller';
import {
  ABUSE_REPORT_REPOSITORY,
  CONVERSATION_REPOSITORY,
  DISCUSSION_POST_REPOSITORY,
  DISCUSSION_SETTINGS_REPOSITORY,
  DM_CONTACTABILITY_PORT,
  MENTION_RESOLVER,
  MODERATION_REPOSITORY,
} from './discussions.tokens';
import {
  CourseMentionResolverAdapter,
  EnrollmentDmContactabilityAdapter,
} from './infrastructure/discussions-adapters';
import { DiscussionsSubjectDataAdapter } from './infrastructure/discussions-subject-data.adapter';
import {
  PrismaDiscussionSettingsRepository,
  PrismaPostRepository,
} from './infrastructure/prisma-post.repository';
import { ModerationService } from './moderation/application/moderation.service';
import {
  PrismaAbuseReportRepository,
  PrismaModerationRepository,
} from './moderation/infrastructure/prisma-moderation.repository';
import { ModerationController } from './moderation/presentation/moderation.controller';
import { DiscussionsController } from './presentation/discussions.controller';

/**
 * Course discussions (022) + 049 depth: nested replies, cursor pagination, a private DM inbox,
 * moderation (hide/remove/restore + reports) and the reply/mention/DM outbox wiring 033 consumes.
 *
 * - EntitlementModule supplies the rebound ENTITLEMENT guard (035) consulted live on participation.
 * - ConsentModule → SubjectDataRegistry (037): the discussions PII provider/eraser is registered at init
 *   and now also covers the 049 PII tables (direct_message, abuse_report, conversations).
 * - The three new outbox events (`discussion.reply.added` / `.user.mentioned` / `.dm.sent`) are EMITTED
 *   here; 033's single subscriber owns delivery (Art. XIV) — no notifications call from this module.
 */
@Module({
  imports: [AuthModule, EnrollmentsModule, EntitlementModule, ConsentModule],
  controllers: [DiscussionsController, DirectMessagesController, ModerationController],
  providers: [
    DiscussionsService,
    DiscussionSettingsService,
    DirectMessagesService,
    ModerationService,
    MentionParser,
    DmContactabilityPolicy,
    DiscussionsSubjectDataAdapter,
    { provide: DISCUSSION_POST_REPOSITORY, useClass: PrismaPostRepository },
    { provide: DISCUSSION_SETTINGS_REPOSITORY, useClass: PrismaDiscussionSettingsRepository },
    { provide: CONVERSATION_REPOSITORY, useClass: PrismaConversationRepository },
    { provide: MODERATION_REPOSITORY, useClass: PrismaModerationRepository },
    { provide: ABUSE_REPORT_REPOSITORY, useClass: PrismaAbuseReportRepository },
    { provide: DM_CONTACTABILITY_PORT, useClass: EnrollmentDmContactabilityAdapter },
    { provide: MENTION_RESOLVER, useClass: CourseMentionResolverAdapter },
  ],
  exports: [DiscussionsService],
})
export class DiscussionsModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly adapter: DiscussionsSubjectDataAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.adapter);
    this.registry.registerEraser(this.adapter);
  }
}
