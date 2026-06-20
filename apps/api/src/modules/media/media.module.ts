import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { MediaService } from './application/media.service';
import {
  CleanMalwareScan,
  LocalObjectStorage,
  MediaAvailabilityAdapter,
  TrustingContentVerifier,
} from './infrastructure/default-adapters';
import { PrismaMediaAssetRepository } from './infrastructure/prisma-media.repository';
import {
  CONTENT_VERIFIER,
  MALWARE_SCAN,
  MEDIA_ASSET_REPOSITORY,
  OBJECT_STORAGE,
} from './media.tokens';
import { MediaController } from './presentation/media.controller';

/** Files & media (013). Direct-to-storage uploads, type-verify + AV scan gate, signed delivery links. */
@Module({
  imports: [AuthModule],
  controllers: [MediaController],
  providers: [
    MediaService,
    MediaAvailabilityAdapter,
    { provide: MEDIA_ASSET_REPOSITORY, useClass: PrismaMediaAssetRepository },
    { provide: OBJECT_STORAGE, useClass: LocalObjectStorage },
    { provide: CONTENT_VERIFIER, useClass: TrustingContentVerifier },
    { provide: MALWARE_SCAN, useClass: CleanMalwareScan },
  ],
  // MediaAvailabilityAdapter implements 012's MediaAvailabilityPort — lessons consume it for the
  // no-publish-with-unavailable-asset rule. OBJECT_STORAGE is exported so 050's offline-index reader can
  // reuse 013's signing infrastructure for enrolled-learner downloads.
  exports: [MediaService, MediaAvailabilityAdapter, OBJECT_STORAGE],
})
export class MediaModule {}
