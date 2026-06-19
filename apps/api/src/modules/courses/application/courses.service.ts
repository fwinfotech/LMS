import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { ForbiddenError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { COURSE_REPOSITORY } from '../courses.tokens';
import { Course, type CourseSnapshot, type CourseState } from '../domain/course';
import {
  CourseNotFoundError,
  CourseNotPublishableError,
  NotCourseOwnerError,
  SlugTakenError,
} from '../domain/errors';
import type { CourseRepository } from '../domain/ports';
import { unmetPublishRequirements } from '../domain/publishability';
import { CourseSlug } from '../domain/slug';
import { CourseContentRegistry } from './course-content.registry';
import type { CourseListView, CoursesPageView, CourseView } from './dto';

const toView = (s: CourseSnapshot): CourseView => ({
  id: s.id,
  slug: s.slug,
  title: s.title,
  description: s.description,
  metadata: s.metadata,
  lifecycleState: s.lifecycleState,
  accessRequirement: s.accessRequirement,
  publishedAt: s.publishedAt?.toISOString() ?? null,
  ownerId: s.ownerId,
  sections: s.sections.map((x) => ({ id: x.id, title: x.title, position: x.position })),
});

const toListView = (r: {
  id: string;
  slug: string;
  title: string;
  lifecycleState: CourseState;
  publishedAt: Date | null;
  sectionCount: number;
  createdAt: Date;
}): CourseListView => ({
  id: r.id,
  slug: r.slug,
  title: r.title,
  lifecycleState: r.lifecycleState,
  publishedAt: r.publishedAt?.toISOString() ?? null,
  sectionCount: r.sectionCount,
  createdAt: r.createdAt.toISOString(),
});

/** Course authoring + lifecycle use cases (Art. III). Authz is resource-scoped to the owning instructor. */
@Injectable()
export class CoursesService {
  constructor(
    @Inject(COURSE_REPOSITORY) private readonly repo: CourseRepository,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    private readonly content: CourseContentRegistry,
  ) {}

  async create(
    actor: Principal,
    input: { title: string; description: string; metadata?: Record<string, unknown> },
  ): Promise<CourseView> {
    if (
      !this.policy.canManageResource(actor, { tenantId: actor.tenantId, ownerId: actor.accountId })
    ) {
      throw new ForbiddenError('Only instructors can author courses');
    }
    const base = CourseSlug.fromTitle(input.title).value;
    const now = this.clock.now();
    // freeSlug + create races the (tenant, slug) unique index; on a lost race recompute and retry.
    for (let attempt = 0; ; attempt += 1) {
      const slug = await this.freeSlug(actor.tenantId, base);
      const course = Course.create({
        id: this.ids.uuid(),
        tenantId: actor.tenantId,
        ownerId: actor.accountId,
        slug,
        title: input.title,
        description: input.description,
        ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
        occurredAt: now,
      });
      try {
        await this.repo.create(course);
      } catch (e) {
        if (e instanceof SlugTakenError && attempt < 4) continue;
        throw e;
      }
      await this.audit.record({
        action: 'course.created',
        tenantId: actor.tenantId,
        actorId: actor.accountId,
        resource: 'course',
        resourceId: course.snapshot().id,
        occurredAt: now,
      });
      return toView(course.snapshot());
    }
  }

  async get(actor: Principal, id: string): Promise<CourseView> {
    return toView((await this.load(actor, id)).snapshot());
  }

  async update(
    actor: Principal,
    id: string,
    patch: {
      title?: string;
      description?: string;
      metadata?: Record<string, unknown>;
      slug?: string;
    },
  ): Promise<CourseView> {
    const course = await this.load(actor, id);
    course.editMetadata(patch);
    if (patch.slug !== undefined) {
      const normalized = CourseSlug.create(patch.slug).value;
      if (await this.repo.existsBySlug(actor.tenantId, normalized, id))
        throw new SlugTakenError(normalized);
      course.changeSlug(patch.slug);
    }
    await this.repo.save(course);
    return toView(course.snapshot());
  }

  /** Mark a course free or paid (035; owned by 011). Resource-scoped to the owner/admin via load(). */
  async setAccessRequirement(
    actor: Principal,
    id: string,
    requirement: 'free' | 'paid',
  ): Promise<CourseView> {
    const course = await this.load(actor, id);
    course.setAccessRequirement(requirement);
    await this.repo.save(course);
    await this.audit.record({
      action: 'course.access_requirement.set',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'course',
      resourceId: id,
      metadata: { accessRequirement: requirement },
      occurredAt: this.clock.now(),
    });
    return toView(course.snapshot());
  }

  async setSections(
    actor: Principal,
    id: string,
    sections: ReadonlyArray<{ id?: string; title: string }>,
  ): Promise<CourseView> {
    const course = await this.load(actor, id);
    // Only reuse ids that already belong to THIS course, and only once each — a repeated/foreign id
    // gets a fresh uuid so two inputs can't collapse onto one row.
    const existing = new Set(course.snapshot().sections.map((s) => s.id));
    const used = new Set<string>();
    course.setSections(
      sections.map((x) => {
        if (x.id !== undefined && existing.has(x.id) && !used.has(x.id)) {
          used.add(x.id);
          return { id: x.id, title: x.title };
        }
        return { id: this.ids.uuid(), title: x.title };
      }),
    );
    await this.repo.save(course);
    return toView(course.snapshot());
  }

  async publish(actor: Principal, id: string): Promise<CourseView> {
    const course = await this.load(actor, id);
    const wasPublished = course.state === 'published';
    const now = this.clock.now();
    if (!wasPublished) {
      // Base rule (title/description/≥1 section) + content features' extra rules (012: each section
      // needs a published lesson), reported together.
      const snap = course.snapshot();
      const base = unmetPublishRequirements({
        title: snap.title,
        description: snap.description,
        sectionCount: snap.sections.length,
      });
      const extra = await this.content.get().unmetContent(actor.tenantId, id);
      const unmet = [...base, ...extra];
      if (unmet.length > 0) throw new CourseNotPublishableError(unmet);
    }
    course.publish(now); // domain re-checks the base rule; idempotent if already published
    await this.repo.save(course);
    if (!wasPublished) {
      await this.audit.record({
        action: 'course.published',
        tenantId: actor.tenantId,
        actorId: actor.accountId,
        resource: 'course',
        resourceId: id,
        occurredAt: now,
      });
    }
    return toView(course.snapshot());
  }

  async unpublish(actor: Principal, id: string): Promise<CourseView> {
    const course = await this.load(actor, id);
    const wasPublished = course.state === 'published';
    const now = this.clock.now();
    course.unpublish(now);
    await this.repo.save(course);
    if (wasPublished) {
      await this.audit.record({
        action: 'course.unpublished',
        tenantId: actor.tenantId,
        actorId: actor.accountId,
        resource: 'course',
        resourceId: id,
        occurredAt: now,
      });
    }
    return toView(course.snapshot());
  }

  async listMine(
    actor: Principal,
    opts: { state?: CourseState; page: number; limit: number },
  ): Promise<CoursesPageView> {
    const { items, total } = await this.repo.listByOwner(actor.tenantId, actor.accountId, opts);
    return { items: items.map(toListView), total, page: opts.page, limit: opts.limit };
  }

  private async freeSlug(tenantId: string, base: string): Promise<string> {
    let slug = base;
    let n = 2;
    while (await this.repo.existsBySlug(tenantId, slug)) {
      slug = `${base}-${n}`;
      n += 1;
    }
    return slug;
  }

  private async load(actor: Principal, id: string): Promise<Course> {
    const course = await this.repo.findById(actor.tenantId, id);
    if (!course) throw new CourseNotFoundError();
    if (
      !this.policy.canManageResource(actor, { tenantId: course.tenantId, ownerId: course.ownerId })
    ) {
      throw new NotCourseOwnerError();
    }
    return course;
  }
}
