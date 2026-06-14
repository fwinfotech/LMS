import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { LessonsService } from '../application/lessons.service';
import {
  CreateLessonDto,
  ReorderLessonsDto,
  SetBlocksDto,
  SetPrerequisitesDto,
  SetReleaseDto,
  UpdateLessonDto,
} from './lessons.dto';

@ApiTags('lessons')
@Controller({ path: 'courses', version: '1' })
@UseGuards(JwtAuthGuard)
export class LessonsController {
  constructor(private readonly lessons: LessonsService) {}

  @Post(':courseId/sections/:sectionId/lessons')
  @HttpCode(201)
  create(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('sectionId') sectionId: string,
    @Body() dto: CreateLessonDto,
  ) {
    return this.lessons.createLesson(user, courseId, sectionId, {
      title: dto.title,
      durationMinutes: dto.durationMinutes ?? null,
    });
  }

  @Put(':courseId/sections/:sectionId/lessons/order')
  @HttpCode(204)
  async reorder(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('sectionId') sectionId: string,
    @Body() dto: ReorderLessonsDto,
  ) {
    await this.lessons.reorderLessons(user, courseId, sectionId, dto.orderedIds);
  }

  @Patch(':courseId/lessons/:lessonId')
  update(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
    @Body() dto: UpdateLessonDto,
  ) {
    return this.lessons.updateLesson(user, courseId, lessonId, dto);
  }

  @Delete(':courseId/lessons/:lessonId')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
  ) {
    await this.lessons.removeLesson(user, courseId, lessonId);
  }

  @Put(':courseId/lessons/:lessonId/blocks')
  setBlocks(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
    @Body() dto: SetBlocksDto,
  ) {
    return this.lessons.setBlocks(user, courseId, lessonId, dto.blocks);
  }

  @Put(':courseId/lessons/:lessonId/release')
  setRelease(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
    @Body() dto: SetReleaseDto,
  ) {
    return this.lessons.setRelease(
      user,
      courseId,
      lessonId,
      dto.releaseAt === null ? null : new Date(dto.releaseAt),
    );
  }

  @Put(':courseId/lessons/:lessonId/prerequisites')
  setPrerequisites(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
    @Body() dto: SetPrerequisitesDto,
  ) {
    return this.lessons.setPrerequisites(user, courseId, lessonId, dto.prerequisiteIds);
  }

  @Post(':courseId/lessons/:lessonId/publish')
  @HttpCode(200)
  publish(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
  ) {
    return this.lessons.publishLesson(user, courseId, lessonId);
  }

  @Post(':courseId/lessons/:lessonId/unpublish')
  @HttpCode(200)
  unpublish(
    @CurrentUser() user: Principal,
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
  ) {
    return this.lessons.unpublishLesson(user, courseId, lessonId);
  }

  @Get(':courseId/curriculum')
  curriculum(@CurrentUser() user: Principal, @Param('courseId') courseId: string) {
    return this.lessons.getCurriculum(user, courseId);
  }

  @Get(':courseId/learn')
  learn(@CurrentUser() user: Principal, @Param('courseId') courseId: string) {
    return this.lessons.getLearnerCurriculum(user, courseId);
  }
}
