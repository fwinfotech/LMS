import { Body, Controller, Get, HttpCode, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsString, ValidateNested } from 'class-validator';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { UpdatePreferences } from '../application/update-preferences.use-case';
import { CONTACT_CHANNELS } from '../domain/channel';
import { ALL_CATEGORIES } from '../domain/notification-category';

class PreferenceItemDto {
  @IsString()
  @IsIn(ALL_CATEGORIES as readonly string[])
  category!: string;

  @IsString()
  @IsIn(CONTACT_CHANNELS as readonly string[])
  channel!: string;

  @IsBoolean()
  enabled!: boolean;
}

class UpdatePreferencesDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PreferenceItemDto)
  items!: PreferenceItemDto[];
}

/**
 * 033 — notification preferences (FR-004). GET returns the recipient's preference matrix (required +
 * optional × contact channels); PUT mutes/unmutes OPTIONAL pairs (a required-category mute → 409).
 */
@ApiTags('notifications')
@Controller({ path: 'notifications/preferences', version: '1' })
@UseGuards(JwtAuthGuard)
export class NotificationPreferencesController {
  constructor(private readonly preferences: UpdatePreferences) {}

  @Get()
  getMatrix(@CurrentUser() user: Principal) {
    return this.preferences.getMatrix(user.tenantId, user.accountId);
  }

  @Put()
  @HttpCode(204)
  async update(@CurrentUser() user: Principal, @Body() dto: UpdatePreferencesDto) {
    await this.preferences.update(user.tenantId, user.accountId, dto.items);
  }
}
