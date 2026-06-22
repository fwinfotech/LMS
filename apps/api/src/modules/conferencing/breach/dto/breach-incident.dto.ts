import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

/** The five breach-incident lifecycle states. */
export const BREACH_INCIDENT_STATUSES = [
  'OPEN',
  'ASSESSED',
  'NOTIFYING',
  'NOTIFIED',
  'CLOSED',
] as const;
export type BreachIncidentStatusValue = (typeof BREACH_INCIDENT_STATUSES)[number];

/** The breach severity scale. */
export const BREACH_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type BreachSeverityValue = (typeof BREACH_SEVERITIES)[number];

/** The notice audience for a ledger row. */
export const BREACH_AUDIENCES = ['BOARD', 'PRINCIPAL'] as const;
export type BreachAudienceValue = (typeof BREACH_AUDIENCES)[number];

/** The recipient kind for a ledger row. */
export const BREACH_RECIPIENT_KINDS = ['BOARD', 'ACCOUNT', 'GUEST'] as const;
export type BreachRecipientKindValue = (typeof BREACH_RECIPIENT_KINDS)[number];

/** The append-only ledger row outcome. */
export const BREACH_NOTIFICATION_STATUSES = ['RECORDED', 'DEDUPED', 'SUPPRESSED'] as const;
export type BreachNotificationStatusValue = (typeof BREACH_NOTIFICATION_STATUSES)[number];

/** File a breach incident (the acting Admin records it). PII-light fields only. */
export class CreateBreachIncidentDto {
  @ApiProperty({
    type: 'string',
    description: 'PII-light description of the breach — never copied into audit/notice bodies',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  description!: string;

  @ApiProperty({
    type: 'string',
    format: 'date-time',
    description: 'When the breach was discovered',
  })
  @IsISO8601()
  discoveredAt!: string;

  @ApiPropertyOptional({ type: 'string', enum: BREACH_SEVERITIES })
  @IsOptional()
  @IsIn(BREACH_SEVERITIES)
  severity?: BreachSeverityValue;

  @ApiPropertyOptional({
    type: [String],
    description: 'Affected data-class LABELS (e.g. "contact", "health") — never values',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  affectedDataClasses?: string[];

  @ApiPropertyOptional({ type: [String], format: 'uuid', description: 'Affected meeting ids' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  affectedMeetingIds?: string[];

  @ApiPropertyOptional({ type: [String], format: 'uuid', description: 'Affected recording ids' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  affectedRecordingIds?: string[];
}

/** List filter for the org's breach-incident register. */
export class ListBreachIncidentsQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: BREACH_INCIDENT_STATUSES })
  @IsOptional()
  @IsIn(BREACH_INCIDENT_STATUSES)
  status?: BreachIncidentStatusValue;
}

/** One append-only evidence-ledger row (per dispatch). */
export class BreachNotificationDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', enum: BREACH_AUDIENCES })
  audience!: BreachAudienceValue;

  @ApiProperty({ type: 'string', enum: BREACH_RECIPIENT_KINDS })
  recipientKind!: BreachRecipientKindValue;

  @ApiProperty({ type: 'string', format: 'uuid', nullable: true })
  notificationLogId!: string | null;

  @ApiProperty({ type: 'string', enum: BREACH_NOTIFICATION_STATUSES })
  status!: BreachNotificationStatusValue;

  @ApiProperty({ type: 'string', nullable: true })
  reason!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** A breach-incident register row (no ledger). */
export class BreachIncidentSummaryDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  reference!: string;

  @ApiProperty({ type: 'string', enum: BREACH_SEVERITIES })
  severity!: BreachSeverityValue;

  @ApiProperty({ type: 'string', enum: BREACH_INCIDENT_STATUSES })
  status!: BreachIncidentStatusValue;

  @ApiProperty({ type: 'integer' })
  cohortAccountCount!: number;

  @ApiProperty({ type: 'integer' })
  cohortGuestCount!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  discoveredAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** A full breach-incident view (summary + lifecycle facts + the evidence ledger). */
export class BreachIncidentDetailDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  reference!: string;

  @ApiProperty({ type: 'string' })
  description!: string;

  @ApiProperty({ type: 'string', enum: BREACH_SEVERITIES })
  severity!: BreachSeverityValue;

  @ApiProperty({ type: 'string', enum: BREACH_INCIDENT_STATUSES })
  status!: BreachIncidentStatusValue;

  @ApiProperty({ type: [String] })
  affectedDataClasses!: string[];

  @ApiProperty({ type: [String] })
  affectedMeetingIds!: string[];

  @ApiProperty({ type: [String] })
  affectedRecordingIds!: string[];

  @ApiProperty({ type: 'integer' })
  cohortAccountCount!: number;

  @ApiProperty({ type: 'integer' })
  cohortGuestCount!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  discoveredAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  boardNotifiedAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  principalsNotifiedAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  closedAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: [BreachNotificationDto] })
  notifications!: BreachNotificationDto[];
}

/** The breach-incident register response. */
export class BreachIncidentListDto {
  @ApiProperty({ type: [BreachIncidentSummaryDto] })
  items!: BreachIncidentSummaryDto[];
}
