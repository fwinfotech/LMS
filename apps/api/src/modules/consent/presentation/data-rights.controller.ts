import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { DataRightsService } from '../application/data-rights.service';

@ApiTags('data-rights')
@Controller({ path: 'data-rights', version: '1' })
@UseGuards(JwtAuthGuard)
export class DataRightsController {
  constructor(private readonly rights: DataRightsService) {}

  @Post('exports')
  @HttpCode(202)
  @RateLimit(5, 60)
  requestExport(@CurrentUser() user: Principal) {
    return this.rights.requestExport(user.tenantId, user.accountId);
  }

  @Get('exports/:id')
  getExport(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.rights.getExport(user.tenantId, user.accountId, id);
  }

  @Post('erasures')
  @HttpCode(202)
  @RateLimit(5, 60)
  requestErasure(@CurrentUser() user: Principal) {
    return this.rights.requestErasure(user.tenantId, user.accountId);
  }

  @Get('erasures/:id')
  getErasure(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.rights.getErasure(user.tenantId, user.accountId, id);
  }
}
