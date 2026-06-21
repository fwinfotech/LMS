import { ApiProperty } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/**
 * Feature 029 — the @Public start/verify request body (US1). The session token is the
 * 002 guest_session/meeting_host token, verified IN-HANDLER. The optional PII-free
 * `challenge` label drives the deterministic mock proofing (NEVER a document number/image).
 * The optional `correlationId` flows from x-correlation-id.
 */
export class VerifyIdentityDto {
  @ApiProperty({
    type: String,
    description: 'The 002 guest_session/meeting_host session token (verified in-handler).',
  })
  @IsString()
  @MaxLength(4096)
  sessionToken!: string;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'An OPTIONAL PII-free proofing challenge/method label. NEVER a document number or image.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  challenge?: string;

  @ApiProperty({ type: String, required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  correlationId?: string;
}

/** The PII-free identity-verification record returned by the public + admin surfaces. */
export class IdentityVerificationDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, description: "'acct:<id>' | 'guest:<id>' — the subject." })
  subjectKey!: string;

  @ApiProperty({ enum: ['PENDING', 'VERIFIED', 'REJECTED'] })
  status!: 'PENDING' | 'VERIFIED' | 'REJECTED';

  @ApiProperty({ type: String, nullable: true, description: 'PII-free method label.' })
  method!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'PII-free rejection reason label.' })
  rejectedReason!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  verifiedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;
}

/** The admin list of a meeting's identity-verification records (evidence). */
export class IdentityVerificationListDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: [IdentityVerificationDto] })
  verifications!: IdentityVerificationDto[];
}

/** The admin list-query path param container (orgId/meetingId are path params). */
export class IdentityVerificationListQueryDto {
  @ApiProperty({ type: String, format: 'uuid', required: false })
  @IsOptional()
  @IsUUID()
  meetingId?: string;
}
