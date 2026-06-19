import { AggregateRoot, type DomainEvent, ValidationFailedError } from '@repo/shared-kernel';

import { CannotEditPublishedStructureError, CourseNotPublishableError } from './errors';
import { unmetPublishRequirements } from './publishability';
import { CourseSlug } from './slug';

export type CourseState = 'draft' | 'published';

/** The minimal free/paid access marking owned by 011 (035). Default `free`. The 035 entitlement guard
 * reads it to decide whether to constrain access; pricing/entitlements proper stay in 029. */
export type CourseAccessRequirement = 'free' | 'paid';

export interface SectionData {
  id: string;
  title: string;
  position: number;
}

export interface CourseSnapshot {
  id: string;
  tenantId: string;
  ownerId: string;
  slug: string;
  title: string;
  description: string;
  metadata: Record<string, unknown>;
  lifecycleState: CourseState;
  accessRequirement: CourseAccessRequirement;
  publishedAt: Date | null;
  version: number;
  sections: SectionData[];
}

const assertTitle = (title: string): string => {
  const t = title.trim();
  if (t.length < 1 || t.length > 200) {
    throw new ValidationFailedError('Course title must be 1–200 characters', [
      { field: 'title', message: 'length 1..200' },
    ]);
  }
  return t;
};

const assertDescription = (description: string): string => {
  if (description.length > 5000) {
    throw new ValidationFailedError('Course description is too long', [
      { field: 'description', message: 'max 5000 characters' },
    ]);
  }
  return description;
};

const assertSectionTitle = (title: string): string => {
  const t = title.trim();
  if (t.length < 1 || t.length > 200) {
    throw new ValidationFailedError('Section title must be 1–200 characters', [
      { field: 'section.title', message: 'length 1..200' },
    ]);
  }
  return t;
};

/** Course aggregate (Art. II). Owns the draft→published lifecycle and the publish required-content rule. */
export class Course extends AggregateRoot<string> {
  private constructor(private s: CourseSnapshot) {
    super(s.id);
  }

  static create(input: {
    id: string;
    tenantId: string;
    ownerId: string;
    slug: string;
    title: string;
    description: string;
    metadata?: Record<string, unknown>;
    occurredAt: Date;
  }): Course {
    const course = new Course({
      id: input.id,
      tenantId: input.tenantId,
      ownerId: input.ownerId,
      slug: input.slug,
      title: assertTitle(input.title),
      description: assertDescription(input.description),
      metadata: input.metadata ?? {},
      lifecycleState: 'draft',
      accessRequirement: 'free', // 035: courses are free by default
      publishedAt: null,
      version: 0,
      sections: [],
    });
    course.addEvent(course.event('CourseCreated', input.occurredAt, { slug: input.slug }));
    return course;
  }

  static rehydrate(s: CourseSnapshot): Course {
    return new Course(s);
  }

  get tenantId(): string {
    return this.s.tenantId;
  }
  get ownerId(): string {
    return this.s.ownerId;
  }
  get state(): CourseState {
    return this.s.lifecycleState;
  }
  get accessRequirement(): CourseAccessRequirement {
    return this.s.accessRequirement;
  }

  /** Mark the course free or paid (035). The 035 guard enforces the consequence; courses just owns the
   * marking. Allowed in any lifecycle state (an admin may price a published course). */
  setAccessRequirement(requirement: CourseAccessRequirement): void {
    this.s.accessRequirement = requirement;
  }

  editMetadata(patch: {
    title?: string;
    description?: string;
    metadata?: Record<string, unknown>;
  }): void {
    if (patch.title !== undefined) this.s.title = assertTitle(patch.title);
    if (patch.description !== undefined) this.s.description = assertDescription(patch.description);
    if (patch.metadata !== undefined) this.s.metadata = patch.metadata;
  }

  /** Change the human-readable address — only while a draft; the caller checks tenant-uniqueness. */
  changeSlug(raw: string): void {
    if (this.s.lifecycleState !== 'draft') throw new CannotEditPublishedStructureError();
    this.s.slug = CourseSlug.create(raw).value;
  }

  /** Replace the ordered curriculum structure (draft only). New sections arrive with a generated id. */
  setSections(items: ReadonlyArray<{ id: string; title: string }>): void {
    if (this.s.lifecycleState !== 'draft') throw new CannotEditPublishedStructureError();
    this.s.sections = items.map((x, i) => ({
      id: x.id,
      title: assertSectionTitle(x.title),
      position: i,
    }));
  }

  publish(now: Date): void {
    if (this.s.lifecycleState === 'published') return; // FR-013: idempotent, one announcement
    const unmet = unmetPublishRequirements({
      title: this.s.title,
      description: this.s.description,
      sectionCount: this.s.sections.length,
    });
    if (unmet.length > 0) throw new CourseNotPublishableError(unmet);
    this.s.lifecycleState = 'published';
    this.s.publishedAt = now;
    this.addEvent(
      this.event('CoursePublished', now, { slug: this.s.slug, ownerId: this.s.ownerId }),
    );
  }

  unpublish(now: Date): void {
    if (this.s.lifecycleState !== 'published') return; // idempotent
    this.s.lifecycleState = 'draft';
    this.s.publishedAt = null;
    this.addEvent(this.event('CourseUnpublished', now, { slug: this.s.slug }));
  }

  snapshot(): CourseSnapshot {
    return {
      ...this.s,
      metadata: { ...this.s.metadata },
      sections: this.s.sections.map((x) => ({ ...x })),
    };
  }

  private event(name: string, occurredAt: Date, extra: Record<string, unknown> = {}): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.s.tenantId,
      payload: { courseId: this.id, ...extra },
    };
  }
}
