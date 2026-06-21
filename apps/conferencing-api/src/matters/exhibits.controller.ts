import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import type { ActorRequest } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { ExhibitDto, ExhibitListDto, IntroduceExhibitDto } from './dto/matter.dto.js';
import { ExhibitService } from './exhibit.service.js';

/**
 * Feature 036 (T015) — the exhibit-introduction surface (US2). GET lists a matter's exhibits
 * (matter:read); POST introduces the next gap-free exhibit (matter:manage; mutating + privileged
 * → MFA). Foreign org/matter/source → 404; closed matter → 409; non-Owner/Admin → 403 (recorded).
 */
@ApiTags('matters')
@Controller('orgs/:orgId/matters/:id/exhibits')
export class ExhibitsController {
  constructor(private readonly service: ExhibitService) {}

  @OrgScoped()
  @RequirePermission('matter:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "List a matter's exhibits (ordered by number)" })
  @ApiOkResponse({ type: ExhibitListDto })
  async list(@Param('id') id: string): Promise<ExhibitListDto> {
    return this.service.list(id);
  }

  @OrgScoped()
  @RequirePermission('matter:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Introduce an exhibit (next gap-free per-matter number; hash snapshot; MFA-gated)',
  })
  @ApiCreatedResponse({ type: ExhibitDto })
  async introduce(
    @Req() request: ActorRequest,
    @Param('id') id: string,
    @Body() dto: IntroduceExhibitDto,
  ): Promise<ExhibitDto> {
    return this.service.introduce(id, dto, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('exhibit write reached without an authenticated account');
  }
  return accountId;
}
