import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { VmAccount, VmInvitation } from '@repo/database';
import { ORG_ROLES, type OrgRole } from '@repo/conferencing-domain';
import { IsEmail, IsEnum, IsIn, IsOptional } from 'class-validator';

import { MembershipViewDto } from '../../common/dto/views.dto.js';
import { CursorPaginationQueryDto } from '../../common/pagination.js';

export const INVITATION_STATUSES = [
  'PENDING',
  'ACCEPTED',
  'EXPIRED',
  'REVOKED',
  'SUPERSEDED',
] as const;
export type InvitationStatusView = (typeof INVITATION_STATUSES)[number];

export class InvitedByDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  accountId!: string;

  @ApiProperty({ type: 'string' })
  displayName!: string;
}

export class InvitationViewDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'email' })
  email!: string;

  @ApiProperty({ type: 'string', enum: [...ORG_ROLES] })
  role!: OrgRole;

  @ApiProperty({ type: 'string', enum: [...INVITATION_STATUSES] })
  status!: InvitationStatusView;

  @ApiProperty({ type: InvitedByDto })
  invitedBy!: InvitedByDto;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  statusChangedAt!: string;
}

export function toInvitationView(
  invitation: VmInvitation & { invitedBy: VmAccount },
): InvitationViewDto {
  return {
    id: invitation.id,
    email: invitation.email,
    role: invitation.role as OrgRole,
    status: invitation.status,
    invitedBy: {
      accountId: invitation.invitedByAccountId,
      displayName: invitation.invitedBy.displayName,
    },
    createdAt: invitation.createdAt.toISOString(),
    expiresAt: invitation.expiresAt.toISOString(),
    statusChangedAt: invitation.statusChangedAt.toISOString(),
  };
}

export class CreateInvitationRequestDto {
  @ApiProperty({ type: 'string', format: 'email' })
  @IsEmail()
  email!: string;

  @ApiProperty({ type: 'string', enum: [...ORG_ROLES] })
  @IsEnum(Object.fromEntries(ORG_ROLES.map((role) => [role, role])) as Record<OrgRole, OrgRole>)
  role!: OrgRole;
}

export class CreateInvitationResponseDto {
  @ApiProperty({ type: InvitationViewDto })
  invitation!: InvitationViewDto;

  @ApiProperty({
    type: 'string',
    nullable: true,
    description: 'Prior PENDING invite superseded by this one (FR-021)',
  })
  supersededInvitationId!: string | null;
}

export class ListInvitationsQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: [...INVITATION_STATUSES] })
  @IsOptional()
  @IsIn([...INVITATION_STATUSES])
  status?: InvitationStatusView;

  @ApiPropertyOptional({ type: 'string', format: 'email' })
  @IsOptional()
  @IsEmail()
  email?: string;
}

export class InvitationListResponseDto {
  @ApiProperty({ type: InvitationViewDto, isArray: true })
  items!: InvitationViewDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

export class InvitationPreviewResponseDto {
  @ApiProperty({ type: 'string' })
  organizationName!: string;

  @ApiProperty({ type: 'string', enum: [...ORG_ROLES] })
  role!: OrgRole;

  @ApiProperty({ type: 'string', format: 'email' })
  email!: string;

  @ApiProperty({ type: 'string', enum: ['PENDING'] })
  status!: 'PENDING';

  @ApiProperty({ type: 'string', format: 'date-time' })
  expiresAt!: string;
}

export class AcceptInvitationOrgDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  name!: string;
}

export class AcceptInvitationResponseDto {
  @ApiProperty({ type: MembershipViewDto })
  membership!: MembershipViewDto;

  @ApiProperty({ type: AcceptInvitationOrgDto })
  organization!: AcceptInvitationOrgDto;
}
