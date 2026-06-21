import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentActor } from '../common/decorators/current-actor.decorator.js';
import type { RequestActor } from '../common/request-actor.js';
import { OrgScoped } from '../rbac/org-scoped.decorator.js';
import { RequirePermission } from '../rbac/require-permission.decorator.js';
import { RoomStateResponseDto } from './dto/room.dto.js';
import { RoomService } from './room.service.js';

/** Contract: specs/003-lobby-admission/contracts/room.md (org-scoped). */
@ApiTags('lobby')
@Controller('orgs/:orgId/meetings/:meetingId/lobby/room')
export class RoomController {
  constructor(private readonly rooms: RoomService) {}

  @OrgScoped()
  @RequirePermission('lobby:read')
  @Get()
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: "Read the room's admission state" })
  @ApiOkResponse({ type: RoomStateResponseDto })
  async get(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<RoomStateResponseDto> {
    const room = await this.rooms.getRoom(actor, meetingId);
    return { room };
  }

  @OrgScoped()
  @RequirePermission('lobby:lock')
  @Post('lock')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Lock the room (host-present control, FR-011)' })
  @ApiOkResponse({ type: RoomStateResponseDto })
  async lock(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<RoomStateResponseDto> {
    const room = await this.rooms.lock(actor, meetingId);
    return { room };
  }

  @OrgScoped()
  @RequirePermission('lobby:lock')
  @Post('unlock')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Unlock the room (FR-014)' })
  @ApiOkResponse({ type: RoomStateResponseDto })
  async unlock(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<RoomStateResponseDto> {
    const room = await this.rooms.unlock(actor, meetingId);
    return { room };
  }

  @OrgScoped()
  @RequirePermission('lobby:read')
  @Post('host-present')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'orgId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Mark a host present (enables lock + fan-in, C6)' })
  @ApiOkResponse({ type: RoomStateResponseDto })
  async hostPresent(
    @CurrentActor() actor: RequestActor,
    @Param('meetingId') meetingId: string,
  ): Promise<RoomStateResponseDto> {
    const room = await this.rooms.markHostPresent(actor, meetingId);
    return { room };
  }
}
