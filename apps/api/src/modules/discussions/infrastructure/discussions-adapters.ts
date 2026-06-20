import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { DmContactabilityPort, MentionResolverPort } from '../domain/ports';
import type { DmScope } from '../domain/value-objects';

const db = () => getClient('primary');

/**
 * 049 — share-a-course DM eligibility (FR-007/INV-6), evaluated live against the enrollment graph (no
 * cached contact list). Under `share_course`, A may message B when they share any course context:
 *   - both are actively enrolled in the same course, OR
 *   - one OWNS a course the other is actively enrolled in (learner ↔ owning instructor).
 * Under `org`, any two members of the same tenant qualify. Fail-closed: any ambiguity returns false.
 */
@Injectable()
export class EnrollmentDmContactabilityAdapter implements DmContactabilityPort {
  async canMessage(
    tenantId: string,
    actorId: string,
    targetId: string,
    scope: DmScope,
  ): Promise<boolean> {
    if (actorId === targetId) return false;
    if (scope === 'org') return true; // any same-tenant pair (the actor + target are already tenant-scoped)

    // Courses each member participates in (as active learner or as owner).
    const [actorCourses, targetCourses] = await Promise.all([
      this.courseIdsFor(tenantId, actorId),
      this.courseIdsFor(tenantId, targetId),
    ]);
    for (const c of actorCourses) if (targetCourses.has(c)) return true;
    return false;
  }

  private async courseIdsFor(tenantId: string, memberId: string): Promise<Set<string>> {
    const [enrolled, owned] = await Promise.all([
      db().enrollment.findMany({
        where: { tenantId, learnerId: memberId, status: 'active' },
        select: { courseId: true },
      }),
      db().course.findMany({
        where: { tenantId, ownerId: memberId, deletedAt: null },
        select: { id: true },
      }),
    ]);
    const set = new Set<string>();
    for (const e of enrolled) set.add(e.courseId);
    for (const o of owned) set.add(o.id);
    return set;
  }
}

/**
 * 049 — resolves `@handle` tokens to course-participant account ids only (INV-11). A handle is matched
 * against an account's normalized displayName, then constrained to accounts that participate in the
 * course (the owning instructor or an active learner). A non-participant match is dropped — no
 * notification, no existence leak.
 */
@Injectable()
export class CourseMentionResolverAdapter implements MentionResolverPort {
  async resolve(tenantId: string, courseId: string, handles: readonly string[]): Promise<string[]> {
    if (handles.length === 0) return [];
    const course = await db().course.findFirst({
      where: { id: courseId, tenantId, deletedAt: null },
      select: { ownerId: true },
    });
    if (!course) return [];

    // Eligible participant account ids: the owner + active learners.
    const learners = await db().enrollment.findMany({
      where: { tenantId, courseId, status: 'active' },
      select: { learnerId: true },
    });
    const eligible = new Set<string>([course.ownerId, ...learners.map((l) => l.learnerId)]);
    if (eligible.size === 0) return [];

    // Match handles against the normalized displayName of those eligible accounts.
    const profiles = await db().userProfile.findMany({
      where: { tenantId, accountId: { in: [...eligible] } },
      select: { accountId: true, displayName: true },
    });
    const normalized = new Map<string, string>(); // normalizedName -> accountId
    for (const p of profiles) {
      normalized.set(this.norm(p.displayName), p.accountId);
    }
    const out = new Set<string>();
    for (const h of handles) {
      const id = normalized.get(this.norm(h));
      if (id !== undefined) out.add(id);
    }
    return [...out];
  }

  /** Lowercase + strip non-alphanumerics so `@JaneDoe` matches a "Jane Doe" displayName. */
  private norm(s: string): string {
    return s.toLowerCase().replace(/[^a-z0-9]/g, '');
  }
}
