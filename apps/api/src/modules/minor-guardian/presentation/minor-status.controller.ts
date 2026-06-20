import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { MinorStatusService } from '../application/minor-status.service';

/** Read the caller's derived minor status (036, FR-002). */
@ApiTags('minors')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class MinorStatusController {
  constructor(private readonly minorStatus: MinorStatusService) {}

  @Get('me/minor-status')
  getMyStatus(@CurrentUser() user: Principal) {
    return this.minorStatus.getMyStatus(user);
  }
}
