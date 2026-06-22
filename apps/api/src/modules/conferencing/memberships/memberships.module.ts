import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { MfaModule } from '../mfa/mfa.module';
import { MembershipsController } from './memberships.controller';
import { MembershipsService } from './memberships.service';

/** T054–T056/T075/T091 — MembershipsModule. */
@Module({
  imports: [AuthModule, MfaModule],
  controllers: [MembershipsController],
  providers: [MembershipsService],
})
export class MembershipsModule {}
