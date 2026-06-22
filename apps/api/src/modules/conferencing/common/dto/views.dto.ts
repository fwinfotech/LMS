import { ApiProperty } from '@nestjs/swagger';
import { ORG_ROLES, type OrgRole } from '@repo/conferencing-domain';
import type { Membership, VmAccount } from '@repo/database';

/**
 * Shared response view DTOs (contracts/README.md "Shared DTO shapes").
 * Views never expose credentials/secrets/tokens/session ids (FR-043).
 * NOTE: @ApiProperty types are explicit — the tsx dev runner (esbuild) emits
 * no decorator metadata (repo gotcha).
 */

export class PublicAccountDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'email' })
  email!: string;

  @ApiProperty({ type: 'string' })
  displayName!: string;

  @ApiProperty({ type: 'boolean' })
  emailVerified!: boolean;

  @ApiProperty({ type: 'boolean' })
  mfaEnabled!: boolean;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class MembershipViewDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  accountId!: string;

  @ApiProperty({ type: 'string' })
  displayName!: string;

  @ApiProperty({ type: 'string', format: 'email' })
  email!: string;

  @ApiProperty({ type: 'string', enum: [...ORG_ROLES] })
  role!: OrgRole;

  @ApiProperty({ type: 'string', enum: ['ACTIVE', 'REVOKED'] })
  status!: 'ACTIVE' | 'REVOKED';

  @ApiProperty({ type: 'boolean' })
  mfaEnabled!: boolean;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  revokedAt!: string | null;
}

export class MembershipSummaryDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  organizationId!: string;

  @ApiProperty({ type: 'string', enum: [...ORG_ROLES] })
  role!: OrgRole;
}

export function toPublicAccount(account: VmAccount): PublicAccountDto {
  return {
    id: account.id,
    email: account.email,
    displayName: account.displayName,
    emailVerified: account.emailVerifiedAt !== null,
    mfaEnabled: account.mfaState === 'ENABLED',
    createdAt: account.createdAt.toISOString(),
  };
}

export function toMembershipView(
  membership: Membership & { account: VmAccount },
): MembershipViewDto {
  return {
    id: membership.id,
    accountId: membership.accountId,
    displayName: membership.account.displayName,
    email: membership.account.email,
    role: membership.role as OrgRole,
    status: membership.status,
    mfaEnabled: membership.account.mfaState === 'ENABLED',
    createdAt: membership.createdAt.toISOString(),
    revokedAt: membership.revokedAt?.toISOString() ?? null,
  };
}
