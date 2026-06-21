import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ORG_ROLES } from '@repo/conferencing-domain';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';

import { CursorPaginationQueryDto } from '../../common/pagination.js';

const CREDENTIAL_KINDS = ['API_KEY', 'OAUTH_CLIENT'] as const;
const CREDENTIAL_STATUSES = ['ACTIVE', 'ROTATED', 'REVOKED', 'EXPIRED'] as const;

export type CredentialKindValue = (typeof CREDENTIAL_KINDS)[number];
export type CredentialStatusValue = (typeof CREDENTIAL_STATUSES)[number];

/** The POST (issue) body (contracts/credentials.md). */
export class IssueCredentialDto {
  @ApiProperty({ type: 'string', enum: CREDENTIAL_KINDS })
  @IsIn(CREDENTIAL_KINDS)
  kind!: CredentialKindValue;

  @ApiProperty({ type: 'string' })
  @IsString()
  @Length(1, 100)
  label!: string;

  @ApiProperty({ type: 'string', enum: ORG_ROLES })
  @IsIn(ORG_ROLES)
  mappedRole!: (typeof ORG_ROLES)[number];

  @ApiPropertyOptional({ type: 'string', isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  permissionSubset?: string[];

  @ApiPropertyOptional({ type: 'string', format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  expiresAt?: string;
}

/** The PATCH :id/scope body — narrows within bounds. */
export class SetScopeDto {
  @ApiPropertyOptional({ type: 'string', enum: ORG_ROLES })
  @IsOptional()
  @IsIn(ORG_ROLES)
  mappedRole?: (typeof ORG_ROLES)[number];

  @ApiPropertyOptional({ type: 'string', isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  permissionSubset?: string[];
}

/**
 * The 201 (issue) / rotate response WITH the once-shown plaintext `secret`. The
 * secret is returned EXACTLY ONCE at issue/rotate and never again (the store
 * holds only the argon2id hash).
 */
export class IssuedCredentialDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string' })
  keyId!: string;

  @ApiProperty({ type: 'string', enum: CREDENTIAL_KINDS })
  kind!: CredentialKindValue;

  @ApiProperty({ type: 'string' })
  label!: string;

  @ApiProperty({ type: 'string', enum: ORG_ROLES })
  mappedRole!: (typeof ORG_ROLES)[number];

  @ApiProperty({ type: 'string', isArray: true })
  permissionSubset!: string[];

  @ApiProperty({ type: 'string', enum: CREDENTIAL_STATUSES })
  status!: CredentialStatusValue;

  @ApiProperty({
    type: 'string',
    description: 'The plaintext secret — shown exactly once, never re-readable.',
  })
  secret!: string;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** The list / revoke / scope item — NEVER the secret/hash. */
export class CredentialItemDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string' })
  keyId!: string;

  @ApiProperty({ type: 'string', enum: CREDENTIAL_KINDS })
  kind!: CredentialKindValue;

  @ApiProperty({ type: 'string' })
  label!: string;

  @ApiProperty({ type: 'string', enum: ORG_ROLES })
  mappedRole!: (typeof ORG_ROLES)[number];

  @ApiProperty({ type: 'string', isArray: true })
  permissionSubset!: string[];

  @ApiProperty({ type: 'string', enum: CREDENTIAL_STATUSES })
  status!: CredentialStatusValue;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  lastUsedAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  expiresAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** A cursor page of credentials. */
export class CredentialListDto {
  @ApiProperty({ type: CredentialItemDto, isArray: true })
  items!: CredentialItemDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

/** Filters for the list. */
export class ListCredentialsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: CREDENTIAL_STATUSES })
  @IsOptional()
  @IsIn(CREDENTIAL_STATUSES)
  status?: CredentialStatusValue;
}

export { CREDENTIAL_KINDS, CREDENTIAL_STATUSES };
