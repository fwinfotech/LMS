import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { OperatorRecoveryService } from '../application/operator-recovery.service';
import { GrantOperatorDto } from './operator-recovery.dto';

/**
 * Operator-grant administration (053, FR-014). Granting the operator authority is NOT an operator action —
 * it is gated to member-managers (`canManageMembers`: super_admin / org_owner / org_admin) so the
 * authority can be bootstrapped. The decision is enforced in the application layer; this controller is
 * thin. `Idempotency-Key` on the POST is honored globally.
 */
@ApiTags('operator-recovery')
@Controller({ path: 'operator-recovery/operators', version: '1' })
@UseGuards(JwtAuthGuard)
export class OperatorAdminController {
  constructor(private readonly recovery: OperatorRecoveryService) {}

  @Post()
  @HttpCode(201)
  grant(@CurrentUser() user: Principal, @Body() body: GrantOperatorDto) {
    return this.recovery.grantOperator(user, body.accountId);
  }

  @Delete(':id')
  @HttpCode(200)
  revoke(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.recovery.revokeOperator(user, id);
  }

  @Get()
  list(@CurrentUser() user: Principal) {
    return this.recovery.listOperators(user);
  }
}
