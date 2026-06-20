import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GuestEraser } from './guest-eraser.js';
import { GuestAuthorizationsController } from './guest-authorizations.controller.js';
import { GuestController } from './guest.controller.js';
import { GuestsService } from './guests.service.js';

/** T063/T064 — GuestsModule (research R3). Feature 020 — registers the GUEST
 *  SubjectEraser (self-registers into the @Global SubjectErasureRegistry at init). */
@Module({
  imports: [AuthModule],
  controllers: [GuestAuthorizationsController, GuestController],
  providers: [GuestsService, GuestEraser],
})
export class GuestsModule {}
