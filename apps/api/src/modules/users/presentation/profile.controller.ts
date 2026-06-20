import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import type { PreferencesPatch } from '../application/profile.service';
import { ProfileService } from '../application/profile.service';
import { UpdatePreferencesDto, UpdateProfileDto } from './users.dto';

@ApiTags('profile')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Get('me/profile')
  get(@CurrentUser() user: Principal) {
    return this.profile.getMyProfile(user);
  }

  @Put('me/profile')
  update(@CurrentUser() user: Principal, @Body() dto: UpdateProfileDto) {
    // empty string clears an optional field; absent leaves it unchanged.
    return this.profile.updateMyProfile(user, {
      displayName: dto.displayName,
      avatarUrl:
        dto.avatarUrl === undefined ? undefined : dto.avatarUrl === '' ? null : dto.avatarUrl,
      phone: dto.phone === undefined ? undefined : dto.phone === '' ? null : dto.phone,
      dateOfBirth:
        dto.dateOfBirth === undefined ? undefined : dto.dateOfBirth === '' ? null : dto.dateOfBirth,
    });
  }

  @Get('me/preferences')
  async preferences(@CurrentUser() user: Principal) {
    const p = await this.profile.getMyProfile(user);
    return { locale: p.locale, timezone: p.timezone, notifications: p.notifications };
  }

  @Put('me/preferences')
  updatePreferences(@CurrentUser() user: Principal, @Body() dto: UpdatePreferencesDto) {
    const notifications: NonNullable<PreferencesPatch['notifications']> = {};
    if (dto.notifyEmail !== undefined) notifications.email = dto.notifyEmail;
    if (dto.notifyPush !== undefined) notifications.push = dto.notifyPush;
    if (dto.notifyInApp !== undefined) notifications.inApp = dto.notifyInApp;
    return this.profile.updateMyPreferences(user, {
      locale: dto.locale,
      timezone: dto.timezone,
      ...(Object.keys(notifications).length > 0 ? { notifications } : {}),
    });
  }
}
