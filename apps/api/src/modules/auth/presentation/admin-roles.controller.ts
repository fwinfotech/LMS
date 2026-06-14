import { Body, Controller, HttpCode, Param, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ValidationFailedError } from '@repo/shared-kernel';

import { Audit } from '../../../common/audit/audit.decorator';
import { AuthService } from '../application/auth.service';
import type { Principal } from '../application/policy.service';
import { isRole } from '../domain/role';
import { AssignRoleDto } from './auth.dto';
import { CurrentUser } from './current-user.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';

/** Admin Access & Roles surface (FR-013). Resource-scoped authorization enforced in the policy layer. */
@ApiTags('admin')
@Controller({ path: 'admin/members', version: '1' })
@UseGuards(JwtAuthGuard)
export class AdminRolesController {
  constructor(private readonly auth: AuthService) {}

  @Put(':accountId/role')
  @HttpCode(204)
  @Audit('auth.role_changed')
  async assignRole(
    @CurrentUser() actor: Principal,
    @Param('accountId') accountId: string,
    @Body() dto: AssignRoleDto,
  ) {
    if (!isRole(dto.role)) throw new ValidationFailedError('Unknown role');
    await this.auth.assignRole(actor, accountId, dto.role);
  }
}
