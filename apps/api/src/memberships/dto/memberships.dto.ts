import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional } from 'class-validator';
import { ORG_ROLES, type OrgRole } from '@repo/shared';
import { MembershipViewDto } from '../../common/dto/views.dto.js';
import { CursorPaginationQueryDto } from '../../common/pagination.js';

export class ListMembersQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string', enum: ['ACTIVE', 'REVOKED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'REVOKED'])
  status?: 'ACTIVE' | 'REVOKED';
}

export class MemberListResponseDto {
  @ApiProperty({ type: MembershipViewDto, isArray: true })
  items!: MembershipViewDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

export class ChangeRoleRequestDto {
  @ApiProperty({ type: 'string', enum: [...ORG_ROLES] })
  @IsEnum(
    Object.fromEntries(ORG_ROLES.map((role) => [role, role])) as Record<
      OrgRole,
      OrgRole
    >,
  )
  role!: OrgRole;
}

export class MembershipResponseDto {
  @ApiProperty({ type: MembershipViewDto })
  membership!: MembershipViewDto;
}
