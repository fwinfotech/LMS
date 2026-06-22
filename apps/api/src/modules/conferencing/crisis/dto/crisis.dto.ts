import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Feature 031 — tele-therapy crisis-safety DTOs (spec FR-002/FR-004). The @Public capture +
 * escalation surface verifies the 002 session token IN-HANDLER (in-body); the @OrgScoped admin
 * register read is @RequirePermission('consent:read'). Every property carries an explicit
 * `@ApiProperty({ type })` (repo gotcha — tsx/esbuild emit no decorator metadata). The PII fields
 * (physicalLocationText / emergencyContactPhone / note) round-trip on the request/response but are
 * NEVER copied into an audit payload (the typed crisis-events.ts builders omit them, FR-007).
 */

// --- wire enums (mirror the Prisma enums) ------------------------------------

export const CRISIS_ESCALATION_KINDS = [
  'DUTY_TO_WARN',
  'SAFETY_CONCERN',
  'EMERGENCY_SERVICES_CONTACTED',
  'SELF_HARM_RISK',
] as const;
export type CrisisEscalationKindDto = (typeof CRISIS_ESCALATION_KINDS)[number];

export const CRISIS_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type CrisisSeverityDto = (typeof CRISIS_SEVERITIES)[number];

// --- capture requests (US1, @Public) -----------------------------------------

/** POST /session/:meetingId/crisis/location — the patient's current physical location. */
export class CaptureLocationDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host/guest_session token (in-body)' })
  @IsString()
  sessionToken!: string;

  @ApiProperty({
    type: String,
    description: 'the patient-stated current physical location (free text; PII, never audited)',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  physicalLocationText!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'server stamps if absent (Article XIII)',
  })
  @IsOptional()
  @IsString()
  correlationId?: string;
}

/** POST /session/:meetingId/crisis/emergency-contact — who to contact in a crisis. */
export class CaptureEmergencyContactDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host/guest_session token (in-body)' })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ type: String, description: 'the emergency contact name (PII, never audited)' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  emergencyContactName!: string;

  @ApiProperty({ type: String, description: 'the emergency contact phone (PII, never audited)' })
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  emergencyContactPhone!: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'relationship to the patient (optional)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  emergencyContactRelationship?: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'server stamps if absent (Article XIII)',
  })
  @IsOptional()
  @IsString()
  correlationId?: string;
}

/** POST /session/:meetingId/crisis/escalate — a host/staff one-tap escalation. */
export class EscalateDto {
  @ApiProperty({ type: String, description: 'the 002 meeting_host/guest_session token (in-body)' })
  @IsString()
  sessionToken!: string;

  @ApiProperty({ enum: CRISIS_ESCALATION_KINDS })
  @IsIn(CRISIS_ESCALATION_KINDS)
  escalationKind!: CrisisEscalationKindDto;

  @ApiProperty({ enum: CRISIS_SEVERITIES })
  @IsIn(CRISIS_SEVERITIES)
  severity!: CrisisSeverityDto;

  @ApiProperty({
    type: String,
    required: false,
    description:
      "the escalation subject ('acct:<id>'|'guest:<id>'); omit for a whole-room escalation",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  subjectKey?: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'the responder evidence note (PII, retained on the immutable row, never audited)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  note?: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'the escalation double-tap idempotency key (a repeat upserts the same row)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotencyKey?: string;

  @ApiProperty({
    type: String,
    required: false,
    description: 'server stamps if absent (Article XIII)',
  })
  @IsOptional()
  @IsString()
  correlationId?: string;
}

// --- capture / escalation results --------------------------------------------

/** The PII-FREE safety-context state after a capture (the gate-readiness echo). */
export class SafetyContextResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  safetyContextId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String })
  subjectKey!: string;

  @ApiProperty({ type: Boolean, description: 'a physical location has been captured' })
  hasLocation!: boolean;

  @ApiProperty({ type: Boolean, description: 'an emergency contact has been captured' })
  hasEmergencyContact!: boolean;

  @ApiProperty({
    type: Boolean,
    description: 'both safety steps are satisfied (join no longer gated)',
  })
  allSatisfied!: boolean;
}

/** The PII-FREE result of an escalation (the responder-evidence acknowledgment). */
export class CrisisEventResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  crisisEventId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, nullable: true })
  subjectKey!: string | null;

  @ApiProperty({ enum: CRISIS_ESCALATION_KINDS })
  escalationKind!: CrisisEscalationKindDto;

  @ApiProperty({ enum: CRISIS_SEVERITIES })
  severity!: CrisisSeverityDto;

  @ApiProperty({
    type: Boolean,
    description: 'true when the notify port recorded a delivery attempt',
  })
  notifyAttempted!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

// --- admin register read (US4, @OrgScoped, PII-free) -------------------------

/** A single crisis-register entry (PII-FREE — NEVER the note / location / phone). */
export class CrisisRegisterEntryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  crisisEventId!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, nullable: true })
  subjectKey!: string | null;

  @ApiProperty({ enum: CRISIS_ESCALATION_KINDS })
  escalationKind!: CrisisEscalationKindDto;

  @ApiProperty({ enum: CRISIS_SEVERITIES })
  severity!: CrisisSeverityDto;

  @ApiProperty({ type: String, format: 'uuid' })
  escalatedByAccountId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** GET /orgs/:orgId/crisis-events (org register) or /meetings/:meetingId/crisis-events. */
export class CrisisRegisterDto {
  @ApiProperty({ type: [CrisisRegisterEntryDto] })
  events!: CrisisRegisterEntryDto[];
}
