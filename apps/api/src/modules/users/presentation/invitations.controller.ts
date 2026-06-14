import { Body, Controller, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { InvitationsService } from '../application/invitations.service';
import { AcceptInviteDto, InviteDto } from './users.dto';

@ApiTags('invitations')
@Controller({ path: 'invitations', version: '1' })
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @RateLimit(20, 60)
  invite(@CurrentUser() user: Principal, @Body() dto: InviteDto) {
    return this.invitations.invite(user, dto.email, dto.role);
  }

  // Public: the invitee has no account yet — they authenticate with the invitation token.
  @Post('accept')
  @HttpCode(200)
  @RateLimit(10, 60)
  accept(@Body() dto: AcceptInviteDto) {
    return this.invitations.accept(dto.token, dto.password, dto.displayName);
  }

  @Post(':id/revoke')
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  async revoke(@CurrentUser() user: Principal, @Param('id') id: string) {
    await this.invitations.revoke(user, id);
  }
}
