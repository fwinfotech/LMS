import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ValidationFailedError } from '@repo/shared-kernel';
import { IsBoolean, IsIn, IsInt, IsString, Max, Min, MinLength } from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { IntegrityService } from '../application/integrity.service';
import { CORPUS_MODES, PROVIDER_STANCES } from '../domain/integrity';

class SetPolicyDto {
  @IsBoolean() monitoringRequired!: boolean;
  @IsBoolean() originalityEnabled!: boolean;
  @IsIn([...CORPUS_MODES]) corpus!: string;
  @IsInt() @Min(0) @Max(100) flagSimilarityPct!: number;
  @IsBoolean() holdFlagged!: boolean;
  @IsIn([...PROVIDER_STANCES]) providerUnavailableStance!: string;
}

class OverrideHoldDto {
  @IsString() @MinLength(1) reason!: string;
}

const requireIdempotencyKey = (key: string | undefined): void => {
  if (!key || key.length === 0) {
    throw new ValidationFailedError('An Idempotency-Key header is required', [
      { field: 'Idempotency-Key', message: 'required' },
    ]);
  }
};

/**
 * 045 academic-integrity HTTP surface (Art. X/XII). Policy author/read (instructor); monitored-session
 * start (learner, consent-gated, Idempotency-Key); grader report read + acknowledge/override; learner
 * summary read. Typed domain errors map to status via the global filter (403/404/409/422).
 */
@ApiTags('integrity')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class IntegrityController {
  constructor(private readonly integrity: IntegrityService) {}

  @Put('assessments/:assessmentId/integrity-policy')
  setPolicy(
    @CurrentUser() user: Principal,
    @Param('assessmentId') assessmentId: string,
    @Body() dto: SetPolicyDto,
  ) {
    return this.integrity.setPolicy(user, assessmentId, dto);
  }

  @Get('assessments/:assessmentId/integrity-policy')
  getPolicy(@CurrentUser() user: Principal, @Param('assessmentId') assessmentId: string) {
    return this.integrity.getPolicy(user, assessmentId);
  }

  @Post('assessments/:assessmentId/integrity/monitored-session')
  @HttpCode(201)
  startMonitoredSession(
    @CurrentUser() user: Principal,
    @Param('assessmentId') assessmentId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.integrity.startMonitoredAttempt(user, assessmentId);
  }

  @Get('submissions/:submissionId/integrity-report')
  getReport(@CurrentUser() user: Principal, @Param('submissionId') submissionId: string) {
    return this.integrity.getReportForGrader(user, submissionId);
  }

  @Get('submissions/:submissionId/integrity-summary')
  getSummary(@CurrentUser() user: Principal, @Param('submissionId') submissionId: string) {
    return this.integrity.getSummaryForLearner(user, submissionId);
  }

  @Post('submissions/:submissionId/integrity-report/acknowledge')
  @HttpCode(200)
  acknowledge(
    @CurrentUser() user: Principal,
    @Param('submissionId') submissionId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.integrity.acknowledgeReport(user, submissionId);
  }

  @Post('submissions/:submissionId/integrity-report/override-hold')
  @HttpCode(200)
  overrideHold(
    @CurrentUser() user: Principal,
    @Param('submissionId') submissionId: string,
    @Body() dto: OverrideHoldDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.integrity.overrideHold(user, submissionId, dto.reason);
  }
}
