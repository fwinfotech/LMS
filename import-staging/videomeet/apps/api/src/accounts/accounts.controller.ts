import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { EmptyResponseDto } from '../auth/dto/auth.dto.js';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import { SelfService } from '../common/decorators/self-service.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { AccountsService } from './accounts.service.js';
import {
  AcceptTermsRequestDto,
  AccountResponseDto,
  ChangePasswordRequestDto,
  ChangePasswordResponseDto,
  EmailChangeConfirmRequestDto,
  EmailChangeRequestDto,
  ErasureRequestDto,
  ErasureResponseDto,
  ExportResponseDto,
  MeResponseDto,
  SessionListResponseDto,
  UpdateMeRequestDto,
} from './dto/accounts.dto.js';
import { TermsResponseDto } from './dto/accounts.dto.js';

/** Contract: specs/001-identity-orgs-access/contracts/account.md */
@ApiTags('account')
@Controller('me')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @SelfService()
  @Get()
  @ApiOperation({ summary: 'Current account + active membership' })
  @ApiOkResponse({ type: MeResponseDto })
  me(@CurrentActor() actor: RequestActor): MeResponseDto {
    return this.accounts.me(actor);
  }

  @SelfService()
  @Patch()
  @ApiOperation({ summary: 'Correct profile data (FR-042; audited old/new)' })
  @ApiOkResponse({ type: AccountResponseDto })
  async updateMe(
    @CurrentActor() actor: RequestActor,
    @Body() dto: UpdateMeRequestDto,
  ): Promise<AccountResponseDto> {
    const account = await this.accounts.updateProfile(actor, dto.displayName);
    return { account };
  }

  @SelfService()
  @Post('password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change password (other sessions revoked; holder notified)' })
  @ApiOkResponse({ type: ChangePasswordResponseDto })
  async changePassword(
    @CurrentActor() actor: RequestActor,
    @Body() dto: ChangePasswordRequestDto,
  ): Promise<ChangePasswordResponseDto> {
    await this.accounts.changePassword(
      actor,
      dto.currentPassword,
      dto.newPassword,
    );
    return { changed: true };
  }

  @SelfService()
  @Post('email-change')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Begin verified email change (link sent to the NEW address)' })
  @ApiOkResponse({ type: EmptyResponseDto })
  async requestEmailChange(
    @CurrentActor() actor: RequestActor,
    @Body() dto: EmailChangeRequestDto,
  ): Promise<EmptyResponseDto> {
    await this.accounts.requestEmailChange(
      actor,
      dto.newEmail,
      dto.currentPassword,
    );
    return {};
  }

  @SelfService()
  @Post('email-change/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm the email change (single-use token)' })
  @ApiOkResponse({ type: AccountResponseDto })
  async confirmEmailChange(
    @CurrentActor() actor: RequestActor,
    @Body() dto: EmailChangeConfirmRequestDto,
  ): Promise<AccountResponseDto> {
    const account = await this.accounts.confirmEmailChange(actor, dto.token);
    return { account };
  }

  // --- sessions (FR-005) -------------------------------------------------------

  @SelfService()
  @Get('sessions')
  @ApiOperation({ summary: 'List active sessions (no token material — FR-043)' })
  @ApiOkResponse({ type: SessionListResponseDto })
  async listSessions(
    @CurrentActor() actor: RequestActor,
  ): Promise<SessionListResponseDto> {
    return this.accounts.listSessions(actor);
  }

  @SelfService()
  @Delete('sessions/:sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke one session (404 for unknown/foreign — indistinguishable)' })
  @ApiNoContentResponse()
  async revokeSession(
    @CurrentActor() actor: RequestActor,
    @Param('sessionId') sessionId: string,
  ): Promise<void> {
    await this.accounts.revokeSession(actor, sessionId);
  }

  @SelfService()
  @Delete('sessions')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke all OTHER sessions' })
  @ApiNoContentResponse()
  async revokeOtherSessions(
    @CurrentActor() actor: RequestActor,
  ): Promise<void> {
    await this.accounts.revokeOtherSessions(actor);
  }

  // --- terms, export & erasure (FR-041/FR-042) -----------------------------------

  @SelfService()
  @Get('terms')
  @ApiOperation({ summary: 'Terms acceptance history + current version' })
  @ApiOkResponse({ type: TermsResponseDto })
  async terms(@CurrentActor() actor: RequestActor): Promise<TermsResponseDto> {
    return this.accounts.terms(actor);
  }

  @SelfService()
  @Post('terms/accept')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Re-accept the current terms version (append-only — Article VIII)' })
  @ApiCreatedResponse({ type: EmptyResponseDto })
  async acceptTerms(
    @CurrentActor() actor: RequestActor,
    @Body() dto: AcceptTermsRequestDto,
  ): Promise<EmptyResponseDto> {
    await this.accounts.acceptTerms(actor, dto.termsVersion);
    return {};
  }

  @SelfService()
  @Get('export')
  @ApiOperation({ summary: 'Data-principal export — zero secrets (FR-042/FR-043)' })
  @ApiOkResponse({ type: ExportResponseDto })
  async export(
    @CurrentActor() actor: RequestActor,
  ): Promise<ExportResponseDto> {
    return this.accounts.export(actor);
  }

  @SelfService()
  @Post('erasure')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Erase the account (anonymized; audit rows persist pseudonymously — C7)' })
  @ApiOkResponse({ type: ErasureResponseDto })
  async erase(
    @CurrentActor() actor: RequestActor,
    @Body() dto: ErasureRequestDto,
  ): Promise<ErasureResponseDto> {
    await this.accounts.erase(actor, dto.password);
    return { erased: true };
  }
}
