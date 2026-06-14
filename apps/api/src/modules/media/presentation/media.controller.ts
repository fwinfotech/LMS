import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { MediaService } from '../application/media.service';
import { RegisterUploadDto } from './media.dto';

@ApiTags('media')
@Controller({ path: 'media', version: '1' })
@UseGuards(JwtAuthGuard)
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post('uploads')
  @HttpCode(201)
  @RateLimit(60, 60)
  register(@CurrentUser() user: Principal, @Body() dto: RegisterUploadDto) {
    return this.media.register(user, dto);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.media.complete(user, id);
  }

  @Get(':id')
  get(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.media.get(user, id);
  }

  @Get(':id/download')
  download(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.media.getDownload(user, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: Principal, @Param('id') id: string) {
    await this.media.remove(user, id);
  }
}
