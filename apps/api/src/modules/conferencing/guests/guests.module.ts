import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { GuestController } from './guest.controller';
import { GuestAuthorizationsController } from './guest-authorizations.controller';
import { GuestEraser } from './guest-eraser';
import { GuestsService } from './guests.service';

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
