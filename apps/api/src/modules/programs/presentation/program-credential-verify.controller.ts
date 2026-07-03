import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import { Public } from '../../auth/presentation/public.decorator';
import { VerifyCredentialService } from '../application/verify-credential.service';

/**
 * 051 — public program-credential verification. No auth guard (unauthenticated, hence `@Public()`),
 * rate-limited (30/min), non-enumerable: an unknown serial returns only `{ valid: false }`. The global
 * rate-limit guard still applies (Art. V).
 */
@ApiTags('programs')
@Public()
@Controller({ version: '1' })
export class ProgramCredentialVerifyController {
  constructor(private readonly verify: VerifyCredentialService) {}

  @Get('program-credentials/verify')
  @RateLimit(30, 60)
  verifyCredential(@Query('serial') serial: string) {
    return this.verify.verifyBySerial(serial ?? '');
  }
}
