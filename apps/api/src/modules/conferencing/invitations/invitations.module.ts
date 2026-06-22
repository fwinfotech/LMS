import { Module } from '@nestjs/common';

import { OrganizationsModule } from '../organizations/organizations.module';
import { InvitationAcceptanceController } from './invitation-acceptance.controller';
import { InvitationExpirySweeper } from './invitation-expiry.sweeper';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';

/** T035–T037/T083 — InvitationsModule. */
@Module({
  imports: [OrganizationsModule],
  controllers: [InvitationsController, InvitationAcceptanceController],
  providers: [InvitationsService, InvitationExpirySweeper],
  // Feature 039 — InteropModule imports InvitationsModule to reuse InvitationsService.create for
  // the CLIENT_ROSTER import target (domain restriction + supersede + already-in-org skip honored;
  // never a raw account insert — FR-009). One-way: interop → invitations.
  exports: [InvitationExpirySweeper, InvitationsService],
})
export class InvitationsModule {}
