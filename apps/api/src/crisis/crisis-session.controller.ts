import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import { CrisisSafetyService } from './crisis-safety.service.js';
import { CrisisEscalationService } from './crisis-escalation.service.js';
import {
  CaptureEmergencyContactDto,
  CaptureLocationDto,
  CrisisEventResultDto,
  EscalateDto,
  SafetyContextResultDto,
} from './dto/crisis.dto.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/**
 * Feature 031 — the PUBLIC participant crisis-safety surface (US1/US3). `@Public()`; the 002
 * meeting_host/guest_session token is verified IN-HANDLER by the service (raw client, scoped by the
 * token's `org` claim — never `@OrgScoped`). POST /location + /emergency-contact (the patient
 * captures their own safety info; flips the matching required step); POST /escalate (the
 * clinician/host one-tap escalation — HOST token only, default-deny).
 */
@ApiTags('crisis')
@Controller('session/:meetingId/crisis')
export class CrisisSessionController {
  constructor(
    private readonly safety: CrisisSafetyService,
    private readonly escalation: CrisisEscalationService,
  ) {}

  @Public()
  @Post('location')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Capture my physical location (gates join) — crisis.location_captured' })
  @ApiOkResponse({ type: SafetyContextResultDto })
  async captureLocation(
    @Param('meetingId') meetingId: string,
    @Body() dto: CaptureLocationDto,
    @Req() req: Request,
  ): Promise<SafetyContextResultDto> {
    const correlationId = dto.correlationId ?? correlationOf(req);
    return this.safety.captureLocation(meetingId, {
      sessionToken: dto.sessionToken,
      physicalLocationText: dto.physicalLocationText,
      ...(correlationId !== '' ? { correlationId } : {}),
    });
  }

  @Public()
  @Post('emergency-contact')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Capture my emergency contact (gates join) — crisis.emergency_contact_captured',
  })
  @ApiOkResponse({ type: SafetyContextResultDto })
  async captureEmergencyContact(
    @Param('meetingId') meetingId: string,
    @Body() dto: CaptureEmergencyContactDto,
    @Req() req: Request,
  ): Promise<SafetyContextResultDto> {
    const correlationId = dto.correlationId ?? correlationOf(req);
    return this.safety.captureEmergencyContact(meetingId, {
      sessionToken: dto.sessionToken,
      emergencyContactName: dto.emergencyContactName,
      emergencyContactPhone: dto.emergencyContactPhone,
      ...(dto.emergencyContactRelationship !== undefined
        ? { emergencyContactRelationship: dto.emergencyContactRelationship }
        : {}),
      ...(correlationId !== '' ? { correlationId } : {}),
    });
  }

  @Public()
  @Post('escalate')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'One-tap crisis escalation (host only, append-only) — crisis.escalated',
  })
  @ApiCreatedResponse({ type: CrisisEventResultDto })
  async escalate(
    @Param('meetingId') meetingId: string,
    @Body() dto: EscalateDto,
    @Req() req: Request,
  ): Promise<CrisisEventResultDto> {
    const correlationId = dto.correlationId ?? correlationOf(req);
    return this.escalation.escalateFromSession(meetingId, {
      sessionToken: dto.sessionToken,
      escalationKind: dto.escalationKind,
      severity: dto.severity,
      ...(dto.subjectKey !== undefined ? { subjectKey: dto.subjectKey } : {}),
      ...(dto.note !== undefined ? { note: dto.note } : {}),
      ...(dto.idempotencyKey !== undefined ? { idempotencyKey: dto.idempotencyKey } : {}),
      ...(correlationId !== '' ? { correlationId } : {}),
    });
  }
}
