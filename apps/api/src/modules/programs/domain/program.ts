import { AggregateRoot, type DomainEvent } from '@repo/shared-kernel';

import { ProgramNotPublishableError } from './errors';

export type ProgramLifecycleState = 'draft' | 'published';

/** A member course's intended order + required flag inside the program. */
export interface MemberInput {
  readonly courseId: string;
  readonly required?: boolean;
}

export interface ProgramMemberSnapshot {
  readonly courseId: string;
  readonly position: number;
  readonly required: boolean;
}

export interface ProgramSnapshot {
  id: string;
  tenantId: string;
  ownerId: string;
  title: string;
  description: string;
  lifecycleState: ProgramLifecycleState;
  publishedAt: Date | null;
  members: ProgramMemberSnapshot[];
}

/**
 * 051 — the Program aggregate (higher-order curriculum). Owns the draft→published lifecycle and the
 * ordered member set: positions are assigned gap-free (0..n-1) in the given order; a duplicate course id
 * is rejected; `required` defaults true. Publishing enforces the required-content rule (title + ≥1
 * member) and is idempotent (re-publishing an already-published program emits no second event). Members
 * can only be (re)set while the program is a draft — that draft-guard is enforced in the application
 * layer where the persisted lifecycle is known.
 */
export class Program extends AggregateRoot<string> {
  private constructor(private s: ProgramSnapshot) {
    super(s.id);
  }

  static create(input: {
    id: string;
    tenantId: string;
    ownerId: string;
    title: string;
    description?: string;
  }): Program {
    return new Program({
      id: input.id,
      tenantId: input.tenantId,
      ownerId: input.ownerId,
      title: input.title.trim(),
      description: input.description?.trim() ?? '',
      lifecycleState: 'draft',
      publishedAt: null,
      members: [],
    });
  }

  static rehydrate(s: ProgramSnapshot): Program {
    return new Program({ ...s, members: [...s.members] });
  }

  get tenantId(): string {
    return this.s.tenantId;
  }
  get ownerId(): string {
    return this.s.ownerId;
  }
  get lifecycleState(): ProgramLifecycleState {
    return this.s.lifecycleState;
  }
  get isDraft(): boolean {
    return this.s.lifecycleState === 'draft';
  }

  updateMetadata(input: { title?: string; description?: string }): void {
    if (input.title !== undefined) this.s.title = input.title.trim();
    if (input.description !== undefined) this.s.description = input.description.trim();
  }

  /**
   * Replace the ordered member set. Positions are assigned gap-free from the array order. A duplicate
   * course id throws (FR-001). Required defaults to true (FR-017). Caller (application) guards draft-only.
   */
  setMembers(members: readonly MemberInput[]): void {
    const seen = new Set<string>();
    const next: ProgramMemberSnapshot[] = [];
    members.forEach((m, i) => {
      if (seen.has(m.courseId)) {
        throw new ProgramNotPublishableError([`duplicate member course ${m.courseId}`]);
      }
      seen.add(m.courseId);
      next.push({ courseId: m.courseId, position: i, required: m.required ?? true });
    });
    this.s.members = next;
  }

  get memberCourseIds(): string[] {
    return this.s.members.map((m) => m.courseId);
  }

  get requiredCourseIds(): string[] {
    return this.s.members.filter((m) => m.required).map((m) => m.courseId);
  }

  /** The required-content rule for publish: a title and at least one member course (FR-003). */
  private unmetPublishRequirements(): string[] {
    const unmet: string[] = [];
    if (this.s.title.trim().length === 0) unmet.push('a title is required');
    if (this.s.members.length === 0) unmet.push('at least one member course is required');
    return unmet;
  }

  /**
   * Draft → published. Idempotent: a no-op (and no event) when already published. Refuses with the named
   * unmet requirements when the required-content rule is not satisfied (FR-003).
   */
  publish(now: Date): void {
    if (this.s.lifecycleState === 'published') return; // idempotent no-op, no second event
    const unmet = this.unmetPublishRequirements();
    if (unmet.length > 0) throw new ProgramNotPublishableError(unmet);
    this.s.lifecycleState = 'published';
    this.s.publishedAt = now;
    this.addEvent(this.event('ProgramPublished', now));
  }

  /** Published → draft. Idempotent: a no-op when already a draft. */
  unpublish(): void {
    if (this.s.lifecycleState === 'draft') return;
    this.s.lifecycleState = 'draft';
  }

  snapshot(): ProgramSnapshot {
    return { ...this.s, members: [...this.s.members] };
  }

  private event(name: string, occurredAt: Date): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.s.tenantId,
      payload: { programId: this.id },
    };
  }
}
