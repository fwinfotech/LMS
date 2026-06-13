import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  Max,
  Min,
} from 'class-validator';

// NOTE: @ApiProperty types are declared explicitly — the dev runner (tsx) uses
// esbuild, which emits no decorator metadata, so swagger cannot infer property types
// from `design:type`. Explicit types keep `pnpm --filter @repo/api openapi:emit`
// correct in every environment (repo gotcha).

/** The known layout modes a meeting default may take (mirrors the template enum). */
export const ORG_DEFAULT_LAYOUT_MODES = [
  'DEFAULT',
  'SPEAKER',
  'GRID',
  'SPOTLIGHT',
] as const;

/** The bounded count of reminder offsets a default may carry. */
const MAX_REMINDER_OFFSETS = 10;

/** GET/PUT response shape (contracts/org-defaults.md). */
export class OrgMeetingDefaultsDto {
  @ApiProperty({ type: 'string', enum: ['WAITING_ROOM', 'OPEN'] })
  admissionPolicy!: 'WAITING_ROOM' | 'OPEN';

  @ApiProperty({ type: 'boolean' })
  recordingDefault!: boolean;

  @ApiProperty({ type: 'string', enum: ORG_DEFAULT_LAYOUT_MODES })
  layoutMode!: string;

  @ApiProperty({ type: 'boolean' })
  chatEnabled!: boolean;

  @ApiProperty({ type: 'string', enum: ['HOST_ONLY', 'EVERYONE'] })
  screenSharePolicy!: 'HOST_ONLY' | 'EVERYONE';

  @ApiProperty({ type: 'number', isArray: true })
  reminderOffsetsMinutes!: number[];

  @ApiProperty({ type: 'string', enum: ['DEFAULT', 'ORG'] })
  source!: 'DEFAULT' | 'ORG';

  @ApiProperty({ type: 'string', nullable: true })
  updatedByAccountId!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  updatedAt!: string | null;
}

/** PUT body (all fields required; whitelist-validated). */
export class UpdateOrgMeetingDefaultsDto {
  @ApiProperty({ type: 'string', enum: ['WAITING_ROOM', 'OPEN'] })
  @IsIn(['WAITING_ROOM', 'OPEN'])
  admissionPolicy!: 'WAITING_ROOM' | 'OPEN';

  @ApiProperty({ type: 'boolean' })
  @IsBoolean()
  recordingDefault!: boolean;

  @ApiProperty({ type: 'string', enum: ORG_DEFAULT_LAYOUT_MODES })
  @IsIn(ORG_DEFAULT_LAYOUT_MODES)
  layoutMode!: string;

  @ApiProperty({ type: 'boolean' })
  @IsBoolean()
  chatEnabled!: boolean;

  @ApiProperty({ type: 'string', enum: ['HOST_ONLY', 'EVERYONE'] })
  @IsIn(['HOST_ONLY', 'EVERYONE'])
  screenSharePolicy!: 'HOST_ONLY' | 'EVERYONE';

  @ApiProperty({
    type: 'number',
    isArray: true,
    description: 'Positive minute offsets before start (bounded count).',
  })
  @IsArray()
  @ArrayMaxSize(MAX_REMINDER_OFFSETS)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(525600, { each: true })
  reminderOffsetsMinutes!: number[];
}
