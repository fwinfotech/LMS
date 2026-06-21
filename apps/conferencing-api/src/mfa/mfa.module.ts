import { Module } from '@nestjs/common';

import { MfaController } from './mfa.controller.js';
import { MfaService } from './mfa.service.js';
import { RecoveryCodesService } from './recovery-codes.service.js';
import { SecretCipher } from './secret-cipher.js';

/** T072/T073 — MfaModule (research R4). */
@Module({
  controllers: [MfaController],
  providers: [MfaService, SecretCipher, RecoveryCodesService],
  exports: [MfaService, SecretCipher, RecoveryCodesService],
})
export class MfaModule {}
