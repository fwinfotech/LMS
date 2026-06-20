import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { Principal } from '../../auth/application/policy.service';
import { CurrentUser } from '../../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../../auth/presentation/jwt-auth.guard';
import { DiscussionsService } from '../application/discussions.service';
import { CreatePostDto, CreateThreadDto, EditBodyDto, PageQueryDto } from './discussions.dto';

/** Course discussions (022 extended by 049): threads, nested replies, cursor pages, edit/delete, settings. */
@ApiTags('discussions')
@Controller({ path: 'courses', version: '1' })
@UseGuards(JwtAuthGuard)
export class DiscussionsController {
  constructor(private readonly discussions: DiscussionsService) {}

  @Post(':courseId/threads')
  @HttpCode(201)
  createThread(
    @CurrentUser() u: Principal,
    @Param('courseId') courseId: string,
    @Body() dto: CreateThreadDto,
  ) {
    return this.discussions.createThread(u, courseId, dto);
  }

  @Get(':courseId/threads')
  listThreads(
    @CurrentUser() u: Principal,
    @Param('courseId') courseId: string,
    @Query() q: PageQueryDto,
  ) {
    return this.discussions.listThreads(u, courseId, q);
  }

  @Post(':courseId/threads/:threadId/posts')
  @HttpCode(201)
  addPost(
    @CurrentUser() u: Principal,
    @Param('courseId') courseId: string,
    @Param('threadId') threadId: string,
    @Body() dto: CreatePostDto,
  ) {
    return dto.parentPostId !== undefined
      ? this.discussions.addReply(u, courseId, threadId, dto.parentPostId, dto.body)
      : this.discussions.addPost(u, courseId, threadId, dto.body);
  }

  @Get(':courseId/threads/:threadId/posts')
  listPosts(
    @CurrentUser() u: Principal,
    @Param('courseId') courseId: string,
    @Param('threadId') threadId: string,
    @Query() q: PageQueryDto,
  ) {
    return this.discussions.listThreadTree(u, courseId, threadId, q);
  }

  @Patch(':courseId/posts/:postId')
  editPost(
    @CurrentUser() u: Principal,
    @Param('courseId') courseId: string,
    @Param('postId') postId: string,
    @Body() dto: EditBodyDto,
  ) {
    return this.discussions.editPost(u, courseId, postId, dto.body);
  }

  @Delete(':courseId/posts/:postId')
  @HttpCode(204)
  async deletePost(
    @CurrentUser() u: Principal,
    @Param('courseId') courseId: string,
    @Param('postId') postId: string,
  ): Promise<void> {
    await this.discussions.deletePost(u, courseId, postId);
  }

  @Get(':courseId/discussions/settings')
  settings(@CurrentUser() u: Principal) {
    return this.discussions.effectiveSettings(u);
  }
}
