import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { RateLimit } from '../../../common/ratelimit/rate-limit.decorator';
import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { ContentStandardsService } from '../application/content-standards.service';
import { DeepLinkDto, ImportPackageDto, PlaceToolDto, RegisterToolDto } from './dtos';

/** 052 authoring surface (instructor/admin) — import packages, register/place tools (Art. X/XII). */
@ApiTags('content-standards')
@Controller({ version: '1' })
@UseGuards(JwtAuthGuard)
export class ContentStandardsAuthoringController {
  constructor(private readonly service: ContentStandardsService) {}

  @Post('courses/:courseId/content-packages')
  @HttpCode(202)
  @RateLimit(20, 60)
  importPackage(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: ImportPackageDto,
  ) {
    return this.service.importPackage(user, courseId, {
      filename: dto.filename,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
    });
  }

  @Get('content-packages/:packageId')
  getImportStatus(@CurrentUser() user: Principal, @Param('packageId') packageId: string) {
    return this.service.getImportStatus(user, packageId);
  }

  @Post('external-tools')
  @HttpCode(201)
  @RateLimit(20, 60)
  registerTool(@CurrentUser() user: Principal, @Body() dto: RegisterToolDto) {
    return this.service.registerTool(user, {
      issuer: dto.issuer,
      clientId: dto.clientId,
      loginUrl: dto.loginUrl,
      launchUrl: dto.launchUrl,
      deepLinkUrl: dto.deepLinkUrl ?? null,
      jwksUrl: dto.jwksUrl,
      agsEnabled: dto.agsEnabled,
    });
  }

  @Post('courses/:courseId/lessons/:lessonId/tool-placements')
  @HttpCode(201)
  @RateLimit(20, 60)
  placeTool(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
    @Body() dto: PlaceToolDto,
  ) {
    return this.service.placeTool(user, courseId, lessonId, {
      toolId: dto.toolId,
      gradebookItemId: dto.gradebookItemId ?? null,
    });
  }

  @Post('tool-placements/:placementId/deep-link')
  @HttpCode(200)
  @RateLimit(20, 60)
  deepLink(
    @CurrentUser() user: Principal,
    @Param('placementId') placementId: string,
    @Body() dto: DeepLinkDto,
  ) {
    return this.service.acceptDeepLink(user, placementId, { token: dto.token });
  }
}
