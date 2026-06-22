import { ApiProperty } from '@nestjs/swagger';

/**
 * T044 — room state DTO (room.md). Explicit `@ApiProperty` on every property.
 */
export class RoomStateDto {
  @ApiProperty({ type: String, format: 'uuid' })
  meetingId!: string;

  @ApiProperty({ type: String, enum: ['WAITING_ROOM', 'OPEN'] })
  admissionPolicy!: 'WAITING_ROOM' | 'OPEN';

  @ApiProperty({ type: Boolean })
  locked!: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lockedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lockedByAccountId!: string | null;

  @ApiProperty({ type: Boolean })
  hostPresent!: boolean;

  @ApiProperty({ type: Number })
  waitingCount!: number;

  @ApiProperty({ type: Number })
  admittedCount!: number;

  @ApiProperty({ type: Number, nullable: true })
  capacity!: number | null;
}

export class RoomStateResponseDto {
  @ApiProperty({ type: RoomStateDto })
  room!: RoomStateDto;
}
