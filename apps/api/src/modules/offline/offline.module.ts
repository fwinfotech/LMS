import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { MediaModule } from '../media/media.module';
import { OfflineIndexService } from './application/offline-index.service';
import { PrismaOfflineIndexReader } from './infrastructure/prisma-offline-index.reader';
import { OFFLINE_INDEX_READER } from './offline.tokens';
import { OfflineIndexController } from './presentation/offline-index.controller';

/**
 * Mobile offline download index (050). Read-only composition over 015 (enrolled-only), 012 (published
 * lessons + content blocks), and 013 (signed delivery links). Adds no new server learning rule or
 * completion authority — the device replays completions into 016 unchanged. MediaModule supplies the 013
 * `OBJECT_STORAGE` signing port reused by the reader; EnrollmentsModule supplies the enrolled-only gate.
 */
@Module({
  imports: [AuthModule, EnrollmentsModule, MediaModule],
  controllers: [OfflineIndexController],
  providers: [
    OfflineIndexService,
    { provide: OFFLINE_INDEX_READER, useClass: PrismaOfflineIndexReader },
  ],
  exports: [OfflineIndexService],
})
export class OfflineModule {}
