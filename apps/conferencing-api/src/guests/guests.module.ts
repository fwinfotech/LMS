import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { GuestController } from './guest.controller.js';
import { GuestAuthorizationsController } from './guest-authorizations.controller.js';
import { GuestEraser } from './guest-eraser.js';
import { GuestsService } from './guests.service.js';

/** T063/T064 — GuestsModule (research R3). Feature 020 — registers the GUEST
 *  SubjectEraser (self-registers into the @Global SubjectErasureRegistry at init). */
@Module({
  imports: [AuthModule],
  controllers: [GuestAuthorizationsController, GuestController],
  providers: [GuestsService, GuestEraser],
  // Feature 039 — InteropModule imports GuestsModule to reuse GuestsService.createAuthorization for
  // the GUEST_LIST import target (the existing guest-authorization flow). One-way: interop → guests.
  exports: [GuestsService],
})
export class GuestsModule {}
