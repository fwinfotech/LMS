import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

import { MembershipViewDto } from '../../common/dto/views.dto.js';

/** Lowercased exact domain label (subdomains are separate entries — FR-025). */
export const DOMAIN_PATTERN =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export class OrganizationDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiProperty({ type: 'number', minimum: 1, maximum: 30 })
  invitationValidityDays!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class OrganizationWithDomainsDto extends OrganizationDto {
  @ApiProperty({ type: 'string', isArray: true })
  domains!: string[];
}

export class CreateOrganizationRequestDto {
  @ApiProperty({ type: 'string', minLength: 1, maxLength: 120 })
  @IsString()
  @Length(1, 120)
  name!: string;
}

export class CreateOrganizationResponseDto {
  @ApiProperty({ type: OrganizationDto })
  organization!: OrganizationDto;

  @ApiProperty({ type: MembershipViewDto })
  membership!: MembershipViewDto;
}

export class GetOrganizationResponseDto {
  @ApiProperty({ type: OrganizationWithDomainsDto })
  organization!: OrganizationWithDomainsDto;
}

export class UpdateOrganizationRequestDto {
  @ApiPropertyOptional({ type: 'string', minLength: 1, maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({
    type: 'number',
    minimum: 1,
    maximum: 30,
    description: 'FR-020: 1–30 days',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  invitationValidityDays?: number;
}

export class UpdateOrganizationResponseDto {
  @ApiProperty({ type: OrganizationDto })
  organization!: OrganizationDto;
}

export class DomainViewDto {
  @ApiProperty({ type: 'string' })
  domain!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class DomainListResponseDto {
  @ApiProperty({ type: DomainViewDto, isArray: true })
  items!: DomainViewDto[];
}

export class AddDomainRequestDto {
  @ApiProperty({ type: 'string', example: 'firm.com' })
  @IsString()
  @Matches(DOMAIN_PATTERN, {
    message: 'domain must be a lowercase exact domain label (e.g. firm.com)',
  })
  domain!: string;
}

export class AddDomainResponseDto {
  @ApiProperty({ type: DomainViewDto })
  domain!: DomainViewDto;
}
