import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  type OnModuleInit,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient } from '@repo/database';
import type { Clock, IdGenerator } from '@repo/shared-kernel';
import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

import { CLOCK, ID_GENERATOR } from '../../common/tokens';
import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { ENTITLEMENT } from '../auth/auth.tokens';
import type { EntitlementPort } from '../auth/domain/ports';
import { atLeast } from '../auth/domain/role';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { EnrollmentsService } from '../enrollments/application/enrollments.service';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { EntitlementModule } from '../entitlement/entitlement.module';
import { DiscussionsSubjectDataAdapter } from './infrastructure/discussions-subject-data.adapter';

const db = () => getClient('primary');

class CreateThreadDto {
  @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @IsString() @MinLength(1) @MaxLength(10000) body!: string;
  @IsOptional() @IsIn(['thread', 'announcement']) kind?: 'thread' | 'announcement';
}
class CreatePostDto {
  @IsString() @MinLength(1) @MaxLength(10000) body!: string;
}

/** Course discussions (022). Threads/posts + announcements, course- + tenant-scoped, role-aware. */
@Injectable()
export class DiscussionsService {
  constructor(
    private readonly enrollments: EnrollmentsService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENTITLEMENT) private readonly entitlement: EntitlementPort,
  ) {}

  async createThread(
    actor: Principal,
    courseId: string,
    input: { title: string; body: string; kind?: 'thread' | 'announcement' },
  ) {
    const staff = await this.assertParticipant(actor, courseId);
    const kind = input.kind ?? 'thread';
    if (kind === 'announcement' && !staff)
      throw new ForbiddenError('Only staff can post announcements');
    const id = this.ids.uuid();
    const now = this.clock.now();
    await db().$transaction(async (tx) => {
      await tx.discussionThread.create({
        data: {
          id,
          tenantId: actor.tenantId,
          courseId,
          authorId: actor.accountId,
          title: input.title,
          kind,
        },
      });
      await tx.discussionPost.create({
        data: {
          id: this.ids.uuid(),
          tenantId: actor.tenantId,
          threadId: id,
          authorId: actor.accountId,
          body: input.body,
          createdAt: now,
        },
      });
    });
    return { id, title: input.title, kind };
  }

  async listThreads(actor: Principal, courseId: string) {
    await this.assertParticipant(actor, courseId);
    const rows = await db().discussionThread.findMany({
      where: { tenantId: actor.tenantId, courseId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((t) => ({
      id: t.id,
      title: t.title,
      kind: t.kind,
      authorId: t.authorId,
      createdAt: t.createdAt.toISOString(),
    }));
  }

  async addPost(actor: Principal, courseId: string, threadId: string, body: string) {
    await this.assertParticipant(actor, courseId);
    const thread = await db().discussionThread.findFirst({
      where: { id: threadId, tenantId: actor.tenantId, courseId },
    });
    if (!thread) throw new NotFoundError('Thread not found');
    const id = this.ids.uuid();
    await db().discussionPost.create({
      data: { id, tenantId: actor.tenantId, threadId, authorId: actor.accountId, body },
    });
    return { id };
  }

  async listPosts(actor: Principal, courseId: string, threadId: string) {
    await this.assertParticipant(actor, courseId);
    const thread = await db().discussionThread.findFirst({
      where: { id: threadId, tenantId: actor.tenantId, courseId },
    });
    if (!thread) throw new NotFoundError('Thread not found');
    const rows = await db().discussionPost.findMany({
      where: { tenantId: actor.tenantId, threadId },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    return rows.map((p) => ({
      id: p.id,
      authorId: p.authorId,
      body: p.body,
      createdAt: p.createdAt.toISOString(),
    }));
  }

  /** A participant is an enrolled learner or the owning instructor / an org admin. Returns staff=true for the latter. */
  private async assertParticipant(actor: Principal, courseId: string): Promise<boolean> {
    const course = await db().course.findFirst({
      where: { id: courseId, tenantId: actor.tenantId, deletedAt: null },
      select: { ownerId: true },
    });
    if (!course) throw new NotFoundError('Course not found');
    const staff = course.ownerId === actor.accountId || atLeast(actor.role, 'org_admin');
    if (staff) return true;
    if (await this.enrollments.isEnrolled(actor.tenantId, actor.accountId, courseId)) {
      // 035 (FR-001): participation consults the SAME entitlement decision point as enrollment, live on
      // every read — not the stale enrollment row. A paid course whose fallback flipped to deny (or whose
      // 029 provider now refuses an unpaid buyer) throws EntitlementUnavailableError, so a learner cannot
      // read or post in a paid discussion they are no longer entitled to.
      await this.entitlement.isAllowed(actor.tenantId, actor.accountId, courseId);
      return false;
    }
    throw new ForbiddenError('You must be enrolled to participate in this discussion');
  }
}

@ApiTags('discussions')
@Controller({ path: 'courses', version: '1' })
@UseGuards(JwtAuthGuard)
class DiscussionsController {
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
  listThreads(@CurrentUser() u: Principal, @Param('courseId') courseId: string) {
    return this.discussions.listThreads(u, courseId);
  }

  @Post(':courseId/threads/:threadId/posts')
  @HttpCode(201)
  addPost(
    @CurrentUser() u: Principal,
    @Param('courseId') courseId: string,
    @Param('threadId') threadId: string,
    @Body() dto: CreatePostDto,
  ) {
    return this.discussions.addPost(u, courseId, threadId, dto.body);
  }

  @Get(':courseId/threads/:threadId/posts')
  listPosts(
    @CurrentUser() u: Principal,
    @Param('courseId') courseId: string,
    @Param('threadId') threadId: string,
  ) {
    return this.discussions.listPosts(u, courseId, threadId);
  }
}

@Module({
  // EntitlementModule supplies the rebound ENTITLEMENT guard (035) consulted live on participation.
  // ConsentModule → SubjectDataRegistry (037: register the discussions PII provider/eraser).
  imports: [AuthModule, EnrollmentsModule, EntitlementModule, ConsentModule],
  controllers: [DiscussionsController],
  providers: [DiscussionsService, DiscussionsSubjectDataAdapter],
  exports: [DiscussionsService],
})
export class DiscussionsModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly adapter: DiscussionsSubjectDataAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.adapter);
    this.registry.registerEraser(this.adapter);
  }
}
