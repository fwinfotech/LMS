import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { OnboardingService } from '../application/onboarding.service';

@ApiTags('onboarding')
@Controller({ version: '1', path: 'onboarding' })
@UseGuards(JwtAuthGuard)
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  /** The fixed-default checklist with each step's done-state computed on read (054, FR-011). */
  @Get('checklist')
  checklist(@CurrentUser() user: Principal) {
    return this.onboarding.getChecklist(user);
  }

  /** Dismiss the checklist (only when complete) → 204; idempotent (054, FR-011). */
  @Post('checklist/dismiss')
  @HttpCode(204)
  dismiss(@CurrentUser() user: Principal) {
    return this.onboarding.dismiss(user);
  }
}
