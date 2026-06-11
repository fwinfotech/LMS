import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module.js';
import { InvitationAcceptanceController } from './invitation-acceptance.controller.js';
import { InvitationExpirySweeper } from './invitation-expiry.sweeper.js';
import { InvitationsController } from './invitations.controller.js';
import { InvitationsService } from './invitations.service.js';

/** T035–T037/T083 — InvitationsModule. */
@Module({
  imports: [OrganizationsModule],
  controllers: [InvitationsController, InvitationAcceptanceController],
  providers: [InvitationsService, InvitationExpirySweeper],
  exports: [InvitationExpirySweeper],
})
export class InvitationsModule {}
