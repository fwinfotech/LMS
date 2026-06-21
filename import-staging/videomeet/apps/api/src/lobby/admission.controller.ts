import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { AdmissionService } from './admission.service.js';
import {
  ArrivalFlagResponseDto,
  ArrivalQueueResponseDto,
  ArrivalViewResponseDto,
  DenyArrivalDto,
  FlagArrivalDto,
  ListArrivalsQueryDto,
  OverrideArrivalDto,
} from './dto/admission.dto.js';

/** Contract: specs/003-lobby-admission/contracts/admission.md (org-scoped). */
@ApiTags('lobby')
@Controller('orgs/:orgId/meetings/:meetingId/lobby')
export class AdmissionController {
  constructor(private readonly admission: AdmissionService) {}

  @OrgScoped()
  @RequirePermission('lobby:read')
  @Get('arrivals')
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'The live FIFO waiting queue, role-projected (FR-019)' })
  @ApiOkResponse({ type: ArrivalQueueResponseDto })
  async list(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Query() query: ListArrivalsQueryDto,
  ): Promise<ArrivalQueueResponseDto> {
    return this.admission.listQueue(actor, meetingId, query.include === 'decided');
  }

  @OrgScoped()
  @RequirePermission('lobby:admit')
  @Post('arrivals/:arrivalId/admit')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'arrivalId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Admit a waiting arrival (idempotent, FR-007)' })
  @ApiOkResponse({ type: ArrivalViewResponseDto })
  async admit(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('arrivalId') arrivalId: string,
  ): Promise<ArrivalViewResponseDto> {
    const arrival = await this.admission.admit(actor, meetingId, arrivalId);
    return { arrival };
  }

  @OrgScoped()
  @RequirePermission('lobby:admit')
  @Post('arrivals/:arrivalId/deny')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'arrivalId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Deny a waiting arrival (FR-008)' })
  @ApiOkResponse({ type: ArrivalViewResponseDto })
  async deny(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('arrivalId') arrivalId: string,
    @Body() dto: DenyArrivalDto,
  ): Promise<ArrivalViewResponseDto> {
    const arrival = await this.admission.deny(actor, meetingId, arrivalId, dto.reason);
    return { arrival };
  }

  @OrgScoped()
  @RequirePermission('lobby:read')
  @Post('arrivals/:arrivalId/flag')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'arrivalId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Annotate an arrival for the host (US4-AS5)' })
  @ApiCreatedResponse({ type: ArrivalFlagResponseDto })
  async flag(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('arrivalId') arrivalId: string,
    @Body() dto: FlagArrivalDto,
  ): Promise<ArrivalFlagResponseDto> {
    const flag = await this.admission.flag(actor, meetingId, arrivalId, dto.note);
    return { flag };
  }

  @OrgScoped()
  @RequirePermission('lobby:admit')
  @Post('arrivals/:arrivalId/override')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'arrivalId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Host override of an assistant decision — host wins (FR-025)' })
  @ApiOkResponse({ type: ArrivalViewResponseDto })
  async override(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
    @Param('arrivalId') arrivalId: string,
    @Body() dto: OverrideArrivalDto,
  ): Promise<ArrivalViewResponseDto> {
    const arrival = await this.admission.override(
      actor,
      meetingId,
      arrivalId,
      dto.outcome,
      dto.reason,
    );
    return { arrival };
  }
}
