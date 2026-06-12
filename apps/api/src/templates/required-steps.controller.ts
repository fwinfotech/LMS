import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { RequiredStepsService } from './required-steps.service.js';
import {
  MeetingRequiredStepDto,
  RequiredStepListDto,
  SatisfyRequiredStepDto,
} from './dto/templates.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token is sent as a Bearer for GET (the 004 room-read pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * T031 — the PUBLIC required-step surface (US2). `@Public()`, the 002
 * meeting_host/guest_session token verified IN-HANDLER by the service (raw client,
 * scoped by the token's `org` claim — the 004/006/008/010 split); never `@OrgScoped`.
 * Satisfy a step (host/staff; default-deny re-checked server-side) + list the
 * meeting's step states (the host checklist; a self-read is NOT audited).
 */
@ApiTags('session')
@Controller('session')
export class RequiredStepsController {
  constructor(private readonly steps: RequiredStepsService) {}

  @Public()
  @Post(':meetingId/required-steps/:stepType/satisfy')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'stepType', type: 'string' })
  @ApiOperation({
    summary:
      'Satisfy a required step — host/staff; composes the backing verdict; refuses a bypass (FR-016/FR-018)',
  })
  @ApiOkResponse({ type: MeetingRequiredStepDto })
  async satisfy(
    @Param('meetingId') meetingId: string,
    @Param('stepType') stepType: string,
    @Body() dto: SatisfyRequiredStepDto,
    @Req() req: Request,
  ): Promise<MeetingRequiredStepDto> {
    const correlationId = dto.correlationId ?? correlationOf(req);
    return this.steps.satisfy({
      sessionToken: dto.sessionToken,
      meetingId,
      stepType,
      ...(correlationId !== '' ? { correlationId } : {}),
    });
  }

  @Public()
  @Get(':meetingId/required-steps')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'sessionToken', required: false, type: 'string' })
  @ApiOperation({ summary: 'List the meeting required-step states (host checklist) — not audited' })
  @ApiOkResponse({ type: RequiredStepListDto })
  async list(
    @Param('meetingId') meetingId: string,
    @Query('sessionToken') sessionTokenQuery: string | undefined,
    @Req() req: Request,
  ): Promise<RequiredStepListDto> {
    const sessionToken = sessionTokenQuery ?? bearerOf(req);
    return this.steps.listSteps({ sessionToken, meetingId });
  }
}
