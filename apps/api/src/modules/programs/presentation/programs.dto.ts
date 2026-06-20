import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CreateProgramDto {
  @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class UpdateProgramDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class MemberDto {
  @IsString() courseId!: string;
  @IsOptional() @IsBoolean() required?: boolean;
}

export class SetMembersDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MemberDto)
  members!: MemberDto[];
}

export class PrerequisiteDto {
  @IsString() courseId!: string;
  @IsString() requiresCourseId!: string;
}

export class SetPrerequisitesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PrerequisiteDto)
  prerequisites!: PrerequisiteDto[];
}

export class CompetencyDto {
  @IsString() @MinLength(1) @MaxLength(200) name!: string;
  @IsArray() @IsString({ each: true }) courseIds!: string[];
}

export class SetCompetenciesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CompetencyDto)
  competencies!: CompetencyDto[];
}
