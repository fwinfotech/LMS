import { Inject, Injectable } from '@nestjs/common';

import { mapAnnouncement } from '../domain/event-mapping';
import type { AnnouncementAudiencePort } from '../domain/ports';
import { announcementSourceId } from '../domain/source-event-id';
import { ANNOUNCEMENT_AUDIENCE } from '../notifications.tokens';
import { HandleDomainEvent } from './handle-domain-event.use-case';

export interface AnnouncementEventPayload {
  readonly announcementId: string;
  readonly audienceType: 'organization' | 'course';
  readonly courseId: string | null;
  readonly title: string;
  readonly body: string;
}

/**
 * 033 — FanOutAnnouncement. Consumed off the outbox `AnnouncementPosted` event: resolve the audience
 * (whole-org or one course's enrolled learners) and raise an `announcement.posted` notification per
 * recipient through HandleDomainEvent. Each per-recipient delivery uses a deterministic sourceEventId
 * (`announcement:{id}:{recipientId}`), so a redelivered event creates no duplicate notification (INV-7).
 */
@Injectable()
export class FanOutAnnouncement {
  constructor(
    @Inject(ANNOUNCEMENT_AUDIENCE) private readonly audience: AnnouncementAudiencePort,
    private readonly handle: HandleDomainEvent,
  ) {}

  async fanOut(tenantId: string, payload: AnnouncementEventPayload): Promise<{ count: number }> {
    const recipients =
      payload.audienceType === 'course' && payload.courseId !== null
        ? await this.audience.courseLearners(tenantId, payload.courseId)
        : await this.audience.organizationLearners(tenantId);

    for (const recipientId of recipients) {
      const sourceEventId = announcementSourceId(payload.announcementId, recipientId);
      const mapped = mapAnnouncement(recipientId, {
        title: payload.title,
        body: payload.body,
        announcementId: payload.announcementId,
      });
      await this.handle.handle(tenantId, sourceEventId, mapped);
    }
    return { count: recipients.length };
  }
}
