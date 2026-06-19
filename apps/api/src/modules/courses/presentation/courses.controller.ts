import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { normalizePageParams } from '@repo/shared-kernel';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { CoursesService } from '../application/courses.service';
import {
  CreateCourseDto,
  ListCoursesQueryDto,
  SetAccessRequirementDto,
  SetSectionsDto,
  UpdateCourseDto,
} from './courses.dto';

@ApiTags('courses')
@Controller({ path: 'courses', version: '1' })
@UseGuards(JwtAuthGuard)
export class CoursesController {
  constructor(private readonly courses: CoursesService) {}

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: Principal, @Body() dto: CreateCourseDto) {
    return this.courses.create(user, {
      title: dto.title,
      description: dto.description ?? '',
      ...(dto.metadata !== undefined ? { metadata: dto.metadata } : {}),
    });
  }

  @Get()
  list(@CurrentUser() user: Principal, @Query() q: ListCoursesQueryDto) {
    const { page, limit } = normalizePageParams({ page: q.page, limit: q.limit });
    return this.courses.listMine(user, {
      page,
      limit,
      ...(q.state !== undefined ? { state: q.state } : {}),
    });
  }

  @Get(':id')
  get(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.courses.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: Principal, @Param('id') id: string, @Body() dto: UpdateCourseDto) {
    return this.courses.update(user, id, dto);
  }

  /** 035: mark a course free or paid; the entitlement guard enforces the consequence. */
  @Put(':id/access-requirement')
  @HttpCode(200)
  setAccessRequirement(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: SetAccessRequirementDto,
  ) {
    return this.courses.setAccessRequirement(user, id, dto.accessRequirement);
  }

  @Put(':id/sections')
  setSections(
    @CurrentUser() user: Principal,
    @Param('id') id: string,
    @Body() dto: SetSectionsDto,
  ) {
    return this.courses.setSections(user, id, dto.sections);
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.courses.publish(user, id);
  }

  @Post(':id/unpublish')
  @HttpCode(200)
  unpublish(@CurrentUser() user: Principal, @Param('id') id: string) {
    return this.courses.unpublish(user, id);
  }
}
