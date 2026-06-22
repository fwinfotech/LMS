import { Module } from '@nestjs/common';

import { MfaController } from './mfa.controller';
import { MfaService } from './mfa.service';
import { RecoveryCodesService } from './recovery-codes.service';
import { SecretCipher } from './secret-cipher';

/** T072/T073 — MfaModule (research R4). */
@Module({
  controllers: [MfaController],
  providers: [MfaService, SecretCipher, RecoveryCodesService],
  exports: [MfaService, SecretCipher, RecoveryCodesService],
})
export class MfaModule {}
