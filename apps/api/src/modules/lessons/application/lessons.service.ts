import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';
import { NotFoundError, ValidationFailedError } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { ENTITLEMENT } from '../../auth/auth.tokens';
import type { EntitlementPort } from '../../auth/domain/ports';
import { CoursesService } from '../../courses/application/courses.service';
import type { BlockInput } from '../domain/content-block';
import { LessonNotFoundError, PrerequisiteCycleError } from '../domain/errors';
import { Lesson, type LessonSnapshot } from '../domain/lesson';
import type { CompletionPort, LessonRepository, MediaAvailabilityPort } from '../domain/ports';
import { CourseReader } from '../infrastructure/course-reader';
import { COMPLETION_PORT, LESSON_REPOSITORY, MEDIA_AVAILABILITY } from '../lessons.tokens';
import type { CurriculumView, LearnerCurriculumView, LearnerLesson, LessonView } from './dto';

const toLessonView = (s: LessonSnapshot): LessonView => ({
  id: s.id,
  courseId: s.courseId,
  sectionId: s.sectionId,
  position: s.position,
  title: s.title,
  durationMinutes: s.durationMinutes,
  published: s.published,
  releaseAt: s.releaseAt?.toISOString() ?? null,
  prerequisiteIds: s.prerequisiteIds,
  blocks: s.blocks.map((b) => ({
    id: b.id,
    kind: b.kind,
    text: b.text,
    assetKey: b.assetKey,
    url: b.url,
    position: b.position,
  })),
});

@Injectable()
export class LessonsService {
  constructor(
    @Inject(LESSON_REPOSITORY) private readonly repo: LessonRepository,
    @Inject(MEDIA_AVAILABILITY) private readonly media: MediaAvailabilityPort,
    @Inject(COMPLETION_PORT) private readonly completion: CompletionPort,
    private readonly courses: CoursesService,
    private readonly courseReader: CourseReader,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENTITLEMENT) private readonly entitlement: EntitlementPort,
  ) {}

  async createLesson(
    actor: Principal,
    courseId: string,
    sectionId: string,
    input: { title: string; durationMinutes?: number | null },
  ): Promise<LessonView> {
    const course = await this.courses.get(actor, courseId); // authorizes owner/admin
    if (!course.sections.some((s) => s.id === sectionId)) {
      throw new ValidationFailedError('Unknown section for this course');
    }
    const siblings = await this.repo.listBySection(actor.tenantId, sectionId);
    const lesson = Lesson.create({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      courseId,
      sectionId,
      position: siblings.length,
      title: input.title,
      durationMinutes: input.durationMinutes ?? null,
    });
    await this.repo.create(lesson);
    return toLessonView(lesson.snapshot());
  }

  async updateLesson(
    actor: Principal,
    courseId: string,
    lessonId: string,
    patch: { title?: string; durationMinutes?: number | null },
  ): Promise<LessonView> {
    const lesson = await this.load(actor, courseId, lessonId);
    lesson.editMeta(patch);
    await this.repo.save(lesson);
    return toLessonView(lesson.snapshot());
  }

  async removeLesson(actor: Principal, courseId: string, lessonId: string): Promise<void> {
    await this.load(actor, courseId, lessonId);
    await this.repo.remove(actor.tenantId, lessonId, this.clock.now());
  }

  async reorderLessons(
    actor: Principal,
    courseId: string,
    sectionId: string,
    orderedIds: readonly string[],
  ): Promise<void> {
    const course = await this.courses.get(actor, courseId); // authorize + get sections
    if (!course.sections.some((s) => s.id === sectionId)) {
      throw new ValidationFailedError('Unknown section for this course'); // no cross-course reorder
    }
    const current = await this.repo.listBySection(actor.tenantId, sectionId);
    const currentIds = new Set(current.map((l) => l.id));
    const unique = new Set(orderedIds);
    if (unique.size !== orderedIds.length) {
      throw new ValidationFailedError('Reorder ids must be unique'); // no gaps/duplicate positions
    }
    if (unique.size !== currentIds.size || !orderedIds.every((id) => currentIds.has(id))) {
      throw new ValidationFailedError('Reorder must list exactly the section’s lessons');
    }
    await this.repo.setPositions(actor.tenantId, sectionId, orderedIds);
  }

  async setBlocks(
    actor: Principal,
    courseId: string,
    lessonId: string,
    blocks: ReadonlyArray<{ id?: string } & BlockInput>,
  ): Promise<LessonView> {
    const lesson = await this.load(actor, courseId, lessonId);
    const existing = new Set(lesson.snapshot().blocks.map((b) => b.id));
    const used = new Set<string>();
    lesson.setBlocks(
      blocks.map((b) => {
        const id =
          b.id !== undefined && existing.has(b.id) && !used.has(b.id) ? b.id : this.ids.uuid();
        used.add(id);
        return { id, input: { kind: b.kind, text: b.text, assetKey: b.assetKey, url: b.url } };
      }),
    );
    await this.repo.save(lesson);
    return toLessonView(lesson.snapshot());
  }

  async setRelease(
    actor: Principal,
    courseId: string,
    lessonId: string,
    releaseAt: Date | null,
  ): Promise<LessonView> {
    const lesson = await this.load(actor, courseId, lessonId);
    lesson.setRelease(releaseAt);
    await this.repo.save(lesson);
    return toLessonView(lesson.snapshot());
  }

  async setPrerequisites(
    actor: Principal,
    courseId: string,
    lessonId: string,
    prerequisiteIds: readonly string[],
  ): Promise<LessonView> {
    const lesson = await this.load(actor, courseId, lessonId);
    const courseLessons = await this.repo.listByCourse(actor.tenantId, courseId);
    const liveIds = new Set(courseLessons.map((l) => l.id));
    for (const p of prerequisiteIds) {
      if (!liveIds.has(p)) {
        throw new ValidationFailedError('A prerequisite must be a lesson in this course', [
          { field: 'prerequisiteIds', message: 'not a lesson in this course' },
        ]);
      }
    }
    assertNoCycle(courseLessons, lessonId, prerequisiteIds);
    lesson.setPrerequisites(prerequisiteIds);
    await this.repo.save(lesson);
    return toLessonView(lesson.snapshot());
  }

  async publishLesson(actor: Principal, courseId: string, lessonId: string): Promise<LessonView> {
    const lesson = await this.load(actor, courseId, lessonId);
    const unavailable = await this.media.unavailable(actor.tenantId, lesson.referencedAssets());
    lesson.publish(new Set(unavailable)); // throws LessonNotPublishableError (no content / unavailable asset)
    await this.repo.save(lesson);
    return toLessonView(lesson.snapshot());
  }

  async unpublishLesson(actor: Principal, courseId: string, lessonId: string): Promise<LessonView> {
    const lesson = await this.load(actor, courseId, lessonId);
    lesson.unpublish();
    await this.repo.save(lesson);
    return toLessonView(lesson.snapshot());
  }

  /** Instructor view: the full curriculum (all lessons, all blocks) for an owned course. */
  async getCurriculum(actor: Principal, courseId: string): Promise<CurriculumView> {
    const course = await this.courses.get(actor, courseId);
    const lessons = await this.repo.listByCourse(actor.tenantId, courseId);
    return {
      courseId,
      sections: course.sections.map((sec) => ({
        sectionId: sec.id,
        title: sec.title,
        position: sec.position,
        lessons: lessons
          .filter((l) => l.sectionId === sec.id)
          .sort((a, b) => a.position - b.position)
          .map((l) => ({
            id: l.id,
            position: l.position,
            title: l.title,
            durationMinutes: l.durationMinutes,
            published: l.published,
            releaseAt: l.releaseAt?.toISOString() ?? null,
            blockCount: l.blocks.length,
          })),
      })),
    };
  }

  /** Learner view: only published+released+unlocked lessons carry content (FR-015). */
  async getLearnerCurriculum(actor: Principal, courseId: string): Promise<LearnerCurriculumView> {
    const course = await this.courseReader.read(actor.tenantId, courseId);
    if (!course || !course.published) throw new NotFoundError('Course not found');
    // 035: course-content access consults the SAME entitlement decision point as enrollment (FR-001).
    // For a paid-marked course with no real provider in deny mode this throws EntitlementUnavailableError
    // (403 ENTITLEMENT_UNAVAILABLE); a free course or a provider grant proceeds unchanged.
    await this.entitlement.isAllowed(actor.tenantId, actor.accountId, courseId);
    const lessons = await this.repo.listByCourse(actor.tenantId, courseId);
    const completed = await this.completion.completedLessonIds(
      actor.tenantId,
      actor.accountId,
      courseId,
    );
    const liveIds = new Set(lessons.map((l) => l.id));
    const now = this.clock.now();

    const evaluate = (l: LessonSnapshot): LearnerLesson => {
      const released = l.releaseAt === null || l.releaseAt <= now;
      // Ignore prerequisites pointing at since-deleted lessons so they can't permanently lock a learner.
      const unlocked = l.prerequisiteIds
        .filter((p) => liveIds.has(p))
        .every((p) => completed.has(p));
      const available = released && unlocked;
      const reason: LearnerLesson['reason'] = !released
        ? 'not_released'
        : !unlocked
          ? 'locked'
          : 'available';
      return {
        id: l.id,
        position: l.position,
        title: l.title,
        durationMinutes: l.durationMinutes,
        available,
        reason,
        blocks: available
          ? l.blocks.map((b) => ({
              id: b.id,
              kind: b.kind,
              text: b.text,
              assetKey: b.assetKey,
              url: b.url,
              position: b.position,
            }))
          : [],
      };
    };

    return {
      courseId,
      sections: course.sections.map((sec) => ({
        sectionId: sec.id,
        title: sec.title,
        position: sec.position,
        lessons: lessons
          .filter((l) => l.sectionId === sec.id && l.published)
          .sort((a, b) => a.position - b.position)
          .map(evaluate),
      })),
    };
  }

  private async load(actor: Principal, courseId: string, lessonId: string): Promise<Lesson> {
    await this.courses.get(actor, courseId); // authorizes owner/admin on the parent course
    const lesson = await this.repo.findById(actor.tenantId, lessonId);
    if (!lesson || lesson.courseId !== courseId) throw new LessonNotFoundError();
    return lesson;
  }
}

/** Pure cycle check over the course's lesson graph with `lessonId`'s prerequisites set to `proposed`. */
const assertNoCycle = (
  lessons: readonly LessonSnapshot[],
  lessonId: string,
  proposed: readonly string[],
): void => {
  const graph = new Map<string, readonly string[]>();
  for (const l of lessons) graph.set(l.id, l.prerequisiteIds);
  graph.set(lessonId, proposed);
  const visiting = new Set<string>();
  const done = new Set<string>();
  const hasCycle = (node: string): boolean => {
    if (visiting.has(node)) return true;
    if (done.has(node)) return false;
    visiting.add(node);
    for (const next of graph.get(node) ?? []) if (hasCycle(next)) return true;
    visiting.delete(node);
    done.add(node);
    return false;
  };
  if (hasCycle(lessonId)) throw new PrerequisiteCycleError();
};
