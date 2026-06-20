import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { ValidationFailedError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { AnnouncementForbiddenError } from '../domain/errors';
import type { AnnouncementAudiencePort } from '../domain/ports';
import { ANNOUNCEMENT_AUDIENCE } from '../notifications.tokens';

const db = () => getClient('primary');

export interface AnnouncementInput {
  readonly audienceType: 'organization' | 'course';
  readonly courseId?: string;
  readonly title: string;
  readonly body: string;
}

export interface AnnouncementResult {
  readonly announcementId: string;
  readonly audienceType: 'organization' | 'course';
  readonly targetedCount: number;
}

/**
 * 033 — SendAnnouncement (FR-002, INV-7). Resource-scoped authz (admin org-wide; an instructor only for a
 * course they own) → persist a DiscussionThread (kind="announcement") + its initial post → append the
 * `AnnouncementPosted` outbox event (single-owner consumer fans out) → append-only audit. Per-recipient
 * fan-out happens off the request path in the subscriber, idempotent on a deterministic sourceEventId, so
 * a retried request (same Idempotency-Key) produces no duplicate notification.
 */
@Injectable()
export class SendAnnouncement {
  constructor(
    private readonly policy: PolicyService,
    @Inject(ANNOUNCEMENT_AUDIENCE) private readonly audience: AnnouncementAudiencePort,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async send(actor: Principal, input: AnnouncementInput): Promise<AnnouncementResult> {
    if (input.title.trim() === '' || input.body.trim() === '') {
      throw new ValidationFailedError('Announcement title and body are required');
    }
    if (
      input.audienceType === 'course' &&
      (input.courseId === undefined || input.courseId === '')
    ) {
      throw new ValidationFailedError('courseId is required for a course announcement', [
        { field: 'courseId', message: 'required_for_course_audience' },
      ]);
    }

    await this.authorize(actor, input);

    const tenantId = actor.tenantId;
    const announcementId = this.ids.uuid();
    const now = this.clock.now();
    const courseId = input.audienceType === 'course' ? input.courseId! : null;

    // Resolve audience BEFORE the write so targetedCount is reported; the subscriber re-resolves at
    // fan-out time so the count is advisory (membership may change), the delivery is authoritative.
    const recipients =
      input.audienceType === 'course'
        ? await this.audience.courseLearners(tenantId, courseId!)
        : await this.audience.organizationLearners(tenantId);

    await db().$transaction(async (tx) => {
      // The announcement thread needs a course; an org-wide announcement is not course-scoped, so the
      // DiscussionThread (course-scoped) is only written for the course audience. Org-wide announcements
      // are stored as a notification fan-out anchored by the announcementId + the audit record.
      if (courseId !== null) {
        await tx.discussionThread.create({
          data: {
            id: announcementId,
            tenantId,
            courseId,
            authorId: actor.accountId,
            title: input.title,
            kind: 'announcement',
          },
        });
        await tx.discussionPost.create({
          data: {
            id: this.ids.uuid(),
            tenantId,
            threadId: announcementId,
            authorId: actor.accountId,
            body: input.body,
            createdAt: now,
          },
        });
      }

      await appendToOutbox(
        tx,
        {
          name: 'AnnouncementPosted',
          occurredAt: now,
          tenantId,
          payload: {
            announcementId,
            audienceType: input.audienceType,
            courseId,
            title: input.title,
            body: input.body,
          },
        },
        { aggregateType: 'Announcement', aggregateId: announcementId, tenantId },
      );
    });

    await this.audit.record({
      action: 'announcement.sent',
      actorId: actor.accountId,
      tenantId,
      resource: 'announcement',
      resourceId: announcementId,
      metadata: { audienceType: input.audienceType, courseId, targetedCount: recipients.length },
      occurredAt: now,
    });

    return {
      announcementId,
      audienceType: input.audienceType,
      targetedCount: recipients.length,
    };
  }

  private async authorize(actor: Principal, input: AnnouncementInput): Promise<void> {
    if (input.audienceType === 'organization') {
      // Org-wide announcements are an admin (org_admin+) ability.
      if (!this.policy.canManageMembers(actor, actor.tenantId)) {
        throw new AnnouncementForbiddenError(
          'Only an administrator can announce organization-wide',
        );
      }
      return;
    }
    // Course audience: admin in-org OR the course's owning instructor.
    const course = await db().course.findFirst({
      where: { id: input.courseId, tenantId: actor.tenantId },
      select: { ownerId: true, tenantId: true },
    });
    if (course === null) {
      throw new AnnouncementForbiddenError('Course not found in this organization');
    }
    if (
      !this.policy.canManageResource(actor, { tenantId: course.tenantId, ownerId: course.ownerId })
    ) {
      throw new AnnouncementForbiddenError();
    }
  }
}
