import { ApiProperty } from '@nestjs/swagger';

/** One downloadable item of a lesson's offline index — a content/media file with a fresh signed link. */
export class OfflineIndexItemDto {
  @ApiProperty({ description: 'Stable per-item id (the content block id).' })
  itemId!: string;

  @ApiProperty({ description: 'The 013 MediaAsset id.' })
  assetId!: string;

  @ApiProperty({ description: 'Content/media kind (e.g. video | file).' })
  kind!: string;

  @ApiProperty({
    description: 'Short-lived 013 signed delivery link the device fetches the bytes under.',
  })
  url!: string;

  @ApiProperty({ description: 'ISO-8601 instant the signed link expires.' })
  expiresAt!: string;

  @ApiProperty({ description: 'Declared on-device size in bytes.' })
  sizeBytes!: number;
}

/** The download index for a published lesson the learner is enrolled in. */
export class OfflineIndexDto {
  @ApiProperty()
  lessonId!: string;

  @ApiProperty()
  courseId!: string;

  @ApiProperty({ type: [OfflineIndexItemDto] })
  items!: OfflineIndexItemDto[];
}
