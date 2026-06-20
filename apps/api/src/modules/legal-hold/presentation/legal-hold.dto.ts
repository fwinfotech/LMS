import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

/** Place a legal hold (037). class-validator decorators are required or the global pipe strips fields. */
export class PlaceLegalHoldDto {
  @IsUUID()
  subjectId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}
