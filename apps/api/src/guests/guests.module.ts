import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GuestAuthorizationsController } from './guest-authorizations.controller.js';
import { GuestController } from './guest.controller.js';
import { GuestsService } from './guests.service.js';

/** T063/T064 — GuestsModule (research R3). */
@Module({
  imports: [AuthModule],
  controllers: [GuestAuthorizationsController, GuestController],
  providers: [GuestsService],
})
export class GuestsModule {}
