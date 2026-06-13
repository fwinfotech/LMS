import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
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
import {
  LegalHoldDto,
  LegalHoldListDto,
  LiftLegalHoldDto,
  ListLegalHoldsQueryDto,
  PlaceLegalHoldDto,
} from './dto/legal-holds.dto.js';
import { LegalHoldsService } from './legal-holds.service.js';

/**
 * T034 — the legal-hold administration surface (US5; contracts/legal-holds.md). GET
 * lists holds (read); POST places a hold (mutating + privileged → MFA); POST :id/lift
 * lifts it. Foreign org/scope → 404; double-lift → 409; non-Owner/Admin → 403 (recorded).
 */
@ApiTags('admin')
@Controller('orgs/:orgId/admin/legal-holds')
export class LegalHoldsController {
  constructor(private readonly service: LegalHoldsService) {}

  @OrgScoped()
  @RequirePermission('retention:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List the org legal holds (filterable, cursor-paged)' })
  @ApiOkResponse({ type: LegalHoldListDto })
  async list(@Query() query: ListLegalHoldsQueryDto): Promise<LegalHoldListDto> {
    return this.service.list(query);
  }

  @OrgScoped()
  @RequirePermission('legalhold:manage')
  @Post()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Place a legal hold (idempotent, audited, MFA-gated)' })
  @ApiCreatedResponse({ type: LegalHoldDto })
  async place(
    @Req() request: ActorRequest,
    @Body() dto: PlaceLegalHoldDto,
  ): Promise<LegalHoldDto> {
    return this.service.place(dto, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('legalhold:manage')
  @Post(':id/lift')
  @HttpCode(200)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Lift a legal hold (409 if already lifted; audited, MFA-gated)' })
  @ApiOkResponse({ type: LegalHoldDto })
  async lift(
    @Req() request: ActorRequest,
    @Param('id') id: string,
    @Body() dto: LiftLegalHoldDto,
  ): Promise<LegalHoldDto> {
    return this.service.lift(id, dto, requireAccountId(request));
  }
}

function requireAccountId(request: ActorRequest): string {
  const accountId = request.actor?.accountId;
  if (accountId === undefined || accountId === null) {
    throw new Error('legal-hold write reached without an authenticated account');
  }
  return accountId;
}
