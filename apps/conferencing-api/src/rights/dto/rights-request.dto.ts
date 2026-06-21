import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

/** The four data-principal rights (DPDP s.12/s.13/s.14). */
export const RIGHTS_REQUEST_TYPES = ['ACCESS', 'CORRECTION', 'ERASURE', 'WITHDRAWAL'] as const;
export type RightsRequestTypeValue = (typeof RIGHTS_REQUEST_TYPES)[number];

/** The lifecycle states (overdue is a FLAG, not a status). */
export const RIGHTS_REQUEST_STATUSES = [
  'RECEIVED',
  'IDENTITY_VERIFIED',
  'FULFILLED',
  'REJECTED',
] as const;
export type RightsRequestStatusValue = (typeof RIGHTS_REQUEST_STATUSES)[number];

/** Intake of a data-principal rights request (the acting Admin records it). */
export class CreateRightsRequestDto {
  @ApiProperty({ type: 'string', enum: RIGHTS_REQUEST_TYPES })
  @IsIn(RIGHTS_REQUEST_TYPES)
  requestType!: RightsRequestTypeValue;

  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'GUEST'] })
  @IsIn(['ACCOUNT', 'GUEST'])
  subjectType!: 'ACCOUNT' | 'GUEST';

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Set when subjectType=ACCOUNT',
  })
  @IsOptional()
  @IsUUID()
  subjectAccountId?: string;

  @ApiPropertyOptional({
    type: 'string',
    format: 'uuid',
    description: 'Set when subjectType=GUEST',
  })
  @IsOptional()
  @IsUUID()
  subjectGuestId?: string;

  @ApiPropertyOptional({
    type: 'string',
    description: 'PII-minimized contact hint (e.g. masked) — never a full email/phone',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  subjectContactHint?: string;

  @ApiPropertyOptional({ type: 'string', description: 'Optional PII-free reason' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** Reject a non-terminal request (a PII-free reason is required). */
export class RejectRightsRequestDto {
  @ApiProperty({ type: 'string', description: 'PII-free rejection reason' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

/** List filter for the org's rights-request register. */
export class ListRightsRequestsQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: RIGHTS_REQUEST_STATUSES })
  @IsOptional()
  @IsIn(RIGHTS_REQUEST_STATUSES)
  status?: RightsRequestStatusValue;

  @ApiPropertyOptional({ type: 'string', enum: RIGHTS_REQUEST_TYPES })
  @IsOptional()
  @IsIn(RIGHTS_REQUEST_TYPES)
  requestType?: RightsRequestTypeValue;

  @ApiPropertyOptional({
    type: 'string',
    description: 'Filter to one subject (acct:<id> | guest:<id>)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  subjectKey?: string;
}

/** One lifecycle transition (append-only ledger view). */
export class RightsRequestTransitionDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', enum: RIGHTS_REQUEST_STATUSES, nullable: true })
  fromStatus!: RightsRequestStatusValue | null;

  @ApiProperty({ type: 'string', enum: RIGHTS_REQUEST_STATUSES })
  toStatus!: RightsRequestStatusValue;

  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'SYSTEM'] })
  actorType!: 'ACCOUNT' | 'SYSTEM';

  @ApiProperty({ type: 'string', nullable: true })
  note!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** A rights-request register row (no transitions). */
export class RightsRequestSummaryDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', enum: RIGHTS_REQUEST_TYPES })
  requestType!: RightsRequestTypeValue;

  @ApiProperty({ type: 'string', enum: RIGHTS_REQUEST_STATUSES })
  status!: RightsRequestStatusValue;

  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'GUEST'] })
  subjectType!: 'ACCOUNT' | 'GUEST';

  @ApiProperty({ type: 'string' })
  subjectKey!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  dueAt!: string;

  @ApiProperty({
    type: 'boolean',
    description: 'true once the SLA deadline has passed without a terminal outcome',
  })
  overdue!: boolean;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** A full rights-request view (summary + lifecycle facts + the transition ledger). */
export class RightsRequestDetailDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', enum: RIGHTS_REQUEST_TYPES })
  requestType!: RightsRequestTypeValue;

  @ApiProperty({ type: 'string', enum: RIGHTS_REQUEST_STATUSES })
  status!: RightsRequestStatusValue;

  @ApiProperty({ type: 'string', enum: ['ACCOUNT', 'GUEST'] })
  subjectType!: 'ACCOUNT' | 'GUEST';

  @ApiProperty({ type: 'string', nullable: true })
  subjectAccountId!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  subjectGuestId!: string | null;

  @ApiProperty({ type: 'string' })
  subjectKey!: string;

  @ApiProperty({ type: 'string', nullable: true })
  subjectContactHint!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  reason!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  identityVerifiedAt!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  identityVerificationMethod!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  dueAt!: string;

  @ApiProperty({ type: 'boolean' })
  overdue!: boolean;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  fulfilledAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  rejectedAt!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  rejectionReason!: string | null;

  @ApiProperty({ type: 'string', format: 'uuid', nullable: true })
  erasureExecutionId!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: [RightsRequestTransitionDto] })
  transitions!: RightsRequestTransitionDto[];
}

/** The rights-request register response. */
export class RightsRequestListDto {
  @ApiProperty({ type: [RightsRequestSummaryDto] })
  items!: RightsRequestSummaryDto[];
}
