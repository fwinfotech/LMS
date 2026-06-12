import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { AppException } from '../common/app.exception.js';
import { CertificateVerifyService } from './certificate-verify.service.js';
import { CertificateVerificationDto } from './dto/certificate.dto.js';

/** A token must be a non-empty base64url string (the issued token shape). */
const BASE64URL = /^[A-Za-z0-9_-]{16,512}$/;

/**
 * T068 — the PUBLIC certificate verify surface. `@Public()`, no auth. ALWAYS returns 200
 * (a verification result, not an error) so a forged token cannot be probed via status
 * codes — an unknown token is `valid:false` + `NOT_VALID_UNKNOWN`. A malformed token (not a
 * base64url string) → 400 VALIDATION_ERROR. Data-minimized + tenant-isolated by
 * construction (the lookup is by token hash alone; no org context).
 */
@ApiTags('verify')
@Controller('verify')
export class CertificateVerifyController {
  constructor(private readonly verifier: CertificateVerifyService) {}

  @Public()
  @Get('certificates/:token')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'token', type: 'string' })
  @ApiOperation({ summary: 'Verify a certificate by token (public, always 200)' })
  @ApiOkResponse({ type: CertificateVerificationDto })
  async verify(@Param('token') token: string): Promise<CertificateVerificationDto> {
    if (!BASE64URL.test(token)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'The verification token is malformed',
      );
    }
    return this.verifier.verify(token);
  }
}
