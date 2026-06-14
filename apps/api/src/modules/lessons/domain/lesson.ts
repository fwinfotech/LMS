import { AggregateRoot, ValidationFailedError } from '@repo/shared-kernel';

import { type BlockData, type BlockInput, validateBlock } from './content-block';
import { assertDuration } from './duration';
import { CannotEditPublishedLessonError, LessonNotPublishableError } from './errors';

export interface LessonSnapshot {
  id: string;
  tenantId: string;
  courseId: string;
  sectionId: string;
  position: number;
  title: string;
  durationMinutes: number | null;
  published: boolean;
  releaseAt: Date | null;
  prerequisiteIds: string[];
  blocks: BlockData[];
}

const assertTitle = (title: string): string => {
  const t = title.trim();
  if (t.length < 1 || t.length > 200) {
    throw new ValidationFailedError('Lesson title must be 1–200 characters', [
      { field: 'title', message: 'length 1..200' },
    ]);
  }
  return t;
};

/** Lesson aggregate (Art. II). A child of Course (011); owns its blocks, release, prereqs, publish rule. */
export class Lesson extends AggregateRoot<string> {
  private constructor(private s: LessonSnapshot) {
    super(s.id);
  }

  static create(input: {
    id: string;
    tenantId: string;
    courseId: string;
    sectionId: string;
    position: number;
    title: string;
    durationMinutes?: number | null;
  }): Lesson {
    return new Lesson({
      id: input.id,
      tenantId: input.tenantId,
      courseId: input.courseId,
      sectionId: input.sectionId,
      position: input.position,
      title: assertTitle(input.title),
      durationMinutes: assertDuration(input.durationMinutes ?? null),
      published: false,
      releaseAt: null,
      prerequisiteIds: [],
      blocks: [],
    });
  }

  static rehydrate(s: LessonSnapshot): Lesson {
    return new Lesson(s);
  }

  get tenantId(): string {
    return this.s.tenantId;
  }
  get courseId(): string {
    return this.s.courseId;
  }
  get published(): boolean {
    return this.s.published;
  }

  editMeta(patch: { title?: string; durationMinutes?: number | null }): void {
    if (patch.title !== undefined) this.s.title = assertTitle(patch.title);
    if (patch.durationMinutes !== undefined)
      this.s.durationMinutes = assertDuration(patch.durationMinutes);
  }

  /** Replace the ordered content blocks (draft only). Each item carries a (caller-assigned) id. */
  setBlocks(items: ReadonlyArray<{ id: string; input: BlockInput }>): void {
    if (this.s.published) throw new CannotEditPublishedLessonError();
    this.s.blocks = items.map((x, i) => ({ id: x.id, position: i, ...validateBlock(x.input) }));
  }

  setRelease(releaseAt: Date | null): void {
    this.s.releaseAt = releaseAt;
  }

  setPrerequisites(ids: readonly string[]): void {
    if (ids.includes(this.id)) {
      throw new ValidationFailedError('A lesson cannot require itself', [
        { field: 'prerequisiteIds', message: 'self-reference' },
      ]);
    }
    this.s.prerequisiteIds = [...new Set(ids)];
  }

  /** Asset references the use case must confirm are available before publishing (FR-008). */
  referencedAssets(): string[] {
    return this.s.blocks.flatMap((b) => (b.assetKey !== null ? [b.assetKey] : []));
  }

  publish(unavailableAssets: ReadonlySet<string>): void {
    if (this.s.published) return; // idempotent
    const unmet: string[] = [];
    if (this.s.blocks.length === 0) unmet.push('no_content');
    for (const b of this.s.blocks) {
      if (b.assetKey !== null && unavailableAssets.has(b.assetKey)) {
        unmet.push(`asset_unavailable:${b.assetKey}`);
      }
    }
    if (unmet.length > 0) throw new LessonNotPublishableError(unmet);
    this.s.published = true;
  }

  unpublish(): void {
    this.s.published = false;
  }

  snapshot(): LessonSnapshot {
    return {
      ...this.s,
      prerequisiteIds: [...this.s.prerequisiteIds],
      blocks: this.s.blocks.map((b) => ({ ...b })),
    };
  }
}
