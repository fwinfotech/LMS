import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import { SelfService } from '../common/decorators/self-service.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import {
  MfaCodeRequestDto,
  MfaEnrollmentResponseDto,
  RecoveryCodesResponseDto,
} from './dto/mfa.dto.js';
import { MfaService } from './mfa.service.js';

/** Contract: specs/001-identity-orgs-access/contracts/account.md (MFA). */
@ApiTags('account')
@Controller('me/mfa')
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @SelfService()
  @Post('enrollment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Provision a TOTP secret (state → PENDING; shown exactly once)' })
  @ApiOkResponse({ type: MfaEnrollmentResponseDto })
  async startEnrollment(
    @CurrentActor() actor: RequestActor,
  ): Promise<MfaEnrollmentResponseDto> {
    return this.mfa.startEnrollment(actor);
  }

  @SelfService()
  @Post('enrollment/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm enrollment with a valid TOTP code (→ ENABLED + 10 recovery codes)' })
  @ApiOkResponse({ type: RecoveryCodesResponseDto })
  async confirmEnrollment(
    @CurrentActor() actor: RequestActor,
    @Body() dto: MfaCodeRequestDto,
  ): Promise<RecoveryCodesResponseDto> {
    return this.mfa.confirmEnrollment(actor, dto.code);
  }

  @SelfService()
  @Post('recovery-codes/regenerate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Regenerate recovery codes (invalidates ALL prior codes — FR-030)' })
  @ApiOkResponse({ type: RecoveryCodesResponseDto })
  async regenerate(
    @CurrentActor() actor: RequestActor,
    @Body() dto: MfaCodeRequestDto,
  ): Promise<RecoveryCodesResponseDto> {
    return this.mfa.regenerateRecoveryCodes(actor, dto.code);
  }

  @SelfService()
  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Voluntary disable — refused for Owner/Admin (409 MFA_REQUIRED_FOR_ROLE)' })
  @ApiNoContentResponse()
  async disable(
    @CurrentActor() actor: RequestActor,
    @Body() dto: MfaCodeRequestDto,
  ): Promise<void> {
    await this.mfa.disable(actor, dto.code);
  }
}
