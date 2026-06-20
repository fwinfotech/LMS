import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ConsentModule } from '../consent/consent.module';
import { LegalHoldService } from './application/legal-hold.service';
import { LegalHoldController } from './presentation/legal-hold.controller';

/**
 * Legal/litigation holds (037, FR-010/011/016). Imports AuthModule (PolicyService for org-scoped
 * compliance authority) and ConsentModule (the bound `LEGAL_HOLD_PORT` + `ERASURE_REPOSITORY` to resume
 * a held erasure on lift). The hold port itself is bound in ConsentModule so DataRightsService /
 * ErasureExecutor consume it without a module cycle.
 */
@Module({
  imports: [AuthModule, ConsentModule],
  controllers: [LegalHoldController],
  providers: [LegalHoldService],
  exports: [LegalHoldService],
})
export class LegalHoldModule {}
