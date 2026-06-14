import { Body, Controller, Get, HttpCode, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { normalizePageParams } from '@repo/shared-kernel';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { MembersService } from '../application/members.service';
import { ChangeRoleDto, ChangeStatusDto, ListUsersQueryDto } from './users.dto';

@ApiTags('users')
@Controller({ path: 'users', version: '1' })
@UseGuards(JwtAuthGuard)
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  list(@CurrentUser() user: Principal, @Query() q: ListUsersQueryDto) {
    const { page, limit } = normalizePageParams({ page: q.page, limit: q.limit });
    return this.members.list(user, {
      page,
      limit,
      ...(q.q !== undefined ? { q: q.q } : {}),
      ...(q.status !== undefined ? { status: q.status } : {}),
    });
  }

  @Get(':id')
  get(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.members.get(user, id);
  }

  @Patch(':id/role')
  @HttpCode(204)
  async changeRole(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: ChangeRoleDto,
  ) {
    await this.members.changeRole(user, id, dto.role);
  }

  @Patch(':id/status')
  @HttpCode(204)
  async changeStatus(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: ChangeStatusDto,
  ) {
    await this.members.setStatus(user, id, dto.active);
  }
}
