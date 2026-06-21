import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { MfaModule } from '../mfa/mfa.module.js';
import { MembershipsController } from './memberships.controller.js';
import { MembershipsService } from './memberships.service.js';

/** T054–T056/T075/T091 — MembershipsModule. */
@Module({
  imports: [AuthModule, MfaModule],
  controllers: [MembershipsController],
  providers: [MembershipsService],
})
export class MembershipsModule {}
