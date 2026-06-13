import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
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
import { CreateSeatGrantDto } from './dto/create-seat-grant.dto.js';
import { UpdateSeatsDto } from './dto/update-seats.dto.js';
import {
  SeatGrantRevokedDto,
  SeatGrantViewDto,
  SeatsViewDto,
} from './dto/billing-views.dto.js';
import { SeatsService } from './seats.service.js';
import { requireAccountId } from './require-account.js';

/**
 * T025 — the seats surface (US1; contracts/seats.md). GET reads (read-gated); PUT sets
 * the base count, POST/DELETE manage temporary grants (Owner-only, mutating + privileged
 * → MFA-gated). Seat-floor breaches → 409 SEAT_FLOOR_BREACH (nothing changes). Foreign
 * org / another org's grant → 404.
 */
@ApiTags('billing')
@Controller('orgs/:orgId/billing/seats')
export class SeatsController {
  constructor(private readonly service: SeatsService) {}

  @OrgScoped()
  @RequirePermission('billing:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Get the seat count, allowance, active members & grants' })
  @ApiOkResponse({ type: SeatsViewDto })
  async get(): Promise<SeatsViewDto> {
    return this.service.getSeats();
  }

  @OrgScoped()
  @RequirePermission('billing:manage')
  @Put()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Set the base seat count (seat-floor validated, audited)' })
  @ApiOkResponse({ type: SeatsViewDto })
  async update(
    @Req() request: ActorRequest,
    @Body() dto: UpdateSeatsDto,
  ): Promise<SeatsViewDto> {
    return this.service.updateSeats(dto.seats, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('billing:manage')
  @Post('grants')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Place a temporary/seasonal seat grant (audited)' })
  @ApiCreatedResponse({ type: SeatGrantViewDto })
  async placeGrant(
    @Req() request: ActorRequest,
    @Body() dto: CreateSeatGrantDto,
  ): Promise<SeatGrantViewDto> {
    return this.service.placeGrant(dto, requireAccountId(request));
  }

  @OrgScoped()
  @RequirePermission('billing:manage')
  @Delete('grants/:grantId')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'grantId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Revoke an active seat grant early (seat-floor respected)' })
  @ApiOkResponse({ type: SeatGrantRevokedDto })
  async revokeGrant(
    @Req() request: ActorRequest,
    @Param('grantId') grantId: string,
  ): Promise<SeatGrantRevokedDto> {
    return this.service.revokeGrant(grantId, requireAccountId(request));
  }
}
