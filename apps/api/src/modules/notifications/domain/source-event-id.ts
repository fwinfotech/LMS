/**
 * 033 — deterministic `sourceEventId` builders (INV-1/INV-7). The DeliveryAttempt unique
 * (tenant,recipient,sourceEventId,channel) makes the per-channel attempt idempotent, so reprocessing an
 * event, replaying an announcement, or re-firing a reminder produces no duplicate notification or send.
 *
 *  - outbox event:  the outbox envelope message id (correlationId = outbox row id), per recipient.
 *  - announcement:  `announcement:{announcementId}:{recipientId}`.
 *  - reminder:      `reminder:{assessmentId}:{leadTime}:{recipientId}`.
 */

export const eventSourceId = (envelopeMessageId: string, recipientId: string): string =>
  `event:${envelopeMessageId}:${recipientId}`;

export const announcementSourceId = (announcementId: string, recipientId: string): string =>
  `announcement:${announcementId}:${recipientId}`;

export const reminderSourceId = (
  assessmentId: string,
  leadTime: string,
  recipientId: string,
): string => `reminder:${assessmentId}:${leadTime}:${recipientId}`;
