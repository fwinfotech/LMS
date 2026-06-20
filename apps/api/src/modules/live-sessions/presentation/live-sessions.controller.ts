import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ValidationFailedError } from '@repo/shared-kernel';
import {
  IsBoolean,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { LiveSessionsService } from '../application/live-sessions.service';

class ScheduleSessionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsISO8601()
  startAt!: string;

  @IsInt()
  @Min(1)
  @Max(1440)
  expectedDurationMinutes!: number;

  @IsOptional()
  @IsBoolean()
  recordingEnabled?: boolean;
}

class RescheduleSessionDto {
  @IsISO8601()
  startAt!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  expectedDurationMinutes?: number;
}

class UpdateSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  activeProvider?: string;

  @IsOptional()
  @IsString()
  recordingPolicy?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  preOpenMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(240)
  postEndMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(240)
  reminderLeadMinutes?: number;
}

const requireIdempotencyKey = (key: string | undefined): void => {
  if (!key || key.length === 0) {
    throw new ValidationFailedError('An Idempotency-Key header is required.', [
      { field: 'Idempotency-Key', message: 'required' },
    ]);
  }
};

/**
 * 043 — the authenticated live-sessions HTTP surface (Art. X/XII). Thin controller: authz + typed errors
 * live in the service. Schedule/reschedule/cancel require `Idempotency-Key`. The learner DTO never carries
 * a host coordinate (INV-3, enforced in the service views).
 */
@ApiTags('live-sessions')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class LiveSessionsController {
  constructor(private readonly live: LiveSessionsService) {}

  @Post('courses/:courseId/live-sessions')
  @HttpCode(201)
  @RateLimit(30, 60)
  schedule(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: ScheduleSessionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.live.schedule(user, courseId, {
      title: dto.title,
      description: dto.description ?? null,
      startAt: new Date(dto.startAt),
      expectedDurationMinutes: dto.expectedDurationMinutes,
      recordingEnabled: dto.recordingEnabled ?? false,
    });
  }

  @Get('courses/:courseId/live-sessions')
  list(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const p = Math.max(1, Number.parseInt(page ?? '1', 10) || 1);
    const ps = Math.min(100, Math.max(1, Number.parseInt(pageSize ?? '20', 10) || 20));
    return this.live.listForCourse(user, courseId, p, ps);
  }

  @Get('live-sessions/settings')
  getSettings(@CurrentUser() user: Principal) {
    return this.live.getSettings(user);
  }

  @Put('live-sessions/settings')
  updateSettings(@CurrentUser() user: Principal, @Body() dto: UpdateSettingsDto) {
    return this.live.updateSettings(user, {
      ...(dto.activeProvider !== undefined ? { activeProvider: dto.activeProvider } : {}),
      ...(dto.recordingPolicy !== undefined
        ? { recordingPolicy: dto.recordingPolicy as 'off' | 'optional' }
        : {}),
      ...(dto.preOpenMinutes !== undefined ? { preOpenMinutes: dto.preOpenMinutes } : {}),
      ...(dto.postEndMinutes !== undefined ? { postEndMinutes: dto.postEndMinutes } : {}),
      ...(dto.reminderLeadMinutes !== undefined
        ? { reminderLeadMinutes: dto.reminderLeadMinutes }
        : {}),
    });
  }

  @Get('live-sessions/:id')
  get(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.live.getSession(user, id);
  }

  @Post('live-sessions/:id/join')
  @HttpCode(200)
  @RateLimit(60, 60)
  join(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.live.getJoinCoordinate(user, id);
  }

  @Patch('live-sessions/:id')
  reschedule(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: RescheduleSessionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.live.reschedule(user, id, {
      startAt: new Date(dto.startAt),
      ...(dto.expectedDurationMinutes !== undefined
        ? { expectedDurationMinutes: dto.expectedDurationMinutes }
        : {}),
    });
  }

  @Post('live-sessions/:id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.live.cancel(user, id);
  }

  @Get('live-sessions/:id/attendance')
  attendance(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.live.attendanceRoll(user, id);
  }

  @Get('live-sessions/:id/attendance/me')
  myAttendance(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.live.myAttendance(user, id);
  }

  @Get('live-sessions/:id/recording')
  recording(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.live.getRecording(user, id);
  }
}
