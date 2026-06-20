import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { OfflineIndexService } from '../application/offline-index.service';
import { OfflineIndexDto } from './offline-index.dto';

/**
 * Offline download index (050). One read-only route composing 015 (enrolled-only), 012 (published lesson +
 * content blocks), and 013 (signed delivery links). The device fetches each item under its link and writes
 * it to the sandbox; re-requesting this route is how it revalidates a stale download (fresh links).
 */
@ApiTags('offline')
@Controller({ path: 'courses', version: '1' })
@UseGuards(JwtAuthGuard)
export class OfflineIndexController {
  constructor(private readonly offline: OfflineIndexService) {}

  @Get(':courseId/lessons/:lessonId/offline-index')
  @ApiOkResponse({ type: OfflineIndexDto })
  offlineIndex(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
  ): Promise<OfflineIndexDto> {
    return this.offline.buildIndex(user, courseId, lessonId);
  }
}
