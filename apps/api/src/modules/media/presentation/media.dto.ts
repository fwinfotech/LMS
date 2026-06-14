import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class RegisterUploadDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  filename!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  contentType!: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(2_000_000_000)
  sizeBytes!: number;

  @ApiProperty({
    required: false,
    description: 'Idempotency key — re-registering the same intent reuses the asset.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  intentKey?: string;
}
