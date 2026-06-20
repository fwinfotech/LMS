import { Module, type OnModuleInit } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { InvitationsService } from './application/invitations.service';
import { MembersService } from './application/members.service';
import { ProfileService } from './application/profile.service';
import { InvitationPiiAdapter } from './infrastructure/invitation-pii.adapter';
import { NoopNotifier } from './infrastructure/notifier.adapter';
import {
  PrismaInvitationRepository,
  PrismaMemberQueryRepository,
  PrismaUserProfileRepository,
} from './infrastructure/prisma-users.repository';
import { UserProfilePiiAdapter } from './infrastructure/user-profile-pii.adapter';
import { InvitationsController } from './presentation/invitations.controller';
import { MembersController } from './presentation/members.controller';
import { ProfileController } from './presentation/profile.controller';
import {
  INVITATION_REPOSITORY,
  MEMBER_QUERY_REPOSITORY,
  NOTIFIER,
  USER_PROFILE_REPOSITORY,
} from './users.tokens';

/** Users & profiles (010). Self-service profiles, admin people-management, invitations (Art. VI/XII). */
@Module({
  imports: [AuthModule, ConsentModule],
  controllers: [ProfileController, MembersController, InvitationsController],
  providers: [
    ProfileService,
    InvitationsService,
    MembersService,
    UserProfilePiiAdapter,
    InvitationPiiAdapter,
    { provide: USER_PROFILE_REPOSITORY, useClass: PrismaUserProfileRepository },
    { provide: INVITATION_REPOSITORY, useClass: PrismaInvitationRepository },
    { provide: MEMBER_QUERY_REPOSITORY, useClass: PrismaMemberQueryRepository },
    { provide: NOTIFIER, useClass: NoopNotifier },
  ],
})
export class UsersModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly profilePii: UserProfilePiiAdapter,
    private readonly invitationPii: InvitationPiiAdapter,
  ) {}

  // Contribute profile + invitation PII to 009's export/erasure fan-out so erasure scrubs both (FR-015,
  // 037 store `invitation`: the invitee's cleartext email must not survive an erasure).
  onModuleInit(): void {
    this.registry.registerProvider(this.profilePii);
    this.registry.registerEraser(this.profilePii);
    this.registry.registerProvider(this.invitationPii);
    this.registry.registerEraser(this.invitationPii);
  }
}
