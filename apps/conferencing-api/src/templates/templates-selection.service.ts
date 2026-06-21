import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import type { ResolvedTemplateConfig } from '@repo/conferencing-domain';

import { AuditEventsRepository } from '../audit/audit-events.repository.js';
import { TemplateEvents } from '../audit/template-events.js';
import type { RequestActor } from '../common/request-actor.js';
import { PRISMA } from '../database/database.module.js';

/**
 * T022 — the required-step row creation + `template.selected` emission the apply
 * path triggers (via the TemplateSelectionInterceptor, AFTER the meeting commits).
 * Idempotent (Article XII): the rows use createMany skipDuplicates on
 * @@unique([meetingId, stepType]); `template.selected` is guarded so a retried
 * create does not double-emit. Raw PrismaClient scoped by the meeting's own org.
 * Runs in its own transaction so the rows + the audit event commit together.
 */
@Injectable()
export class TemplatesSelectionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly auditRepo: AuditEventsRepository,
  ) {}

  async onMeetingCreatedFromTemplate(input: {
    organizationId: string;
    meetingId: string;
    templateId: string;
    resolved: ResolvedTemplateConfig;
    actor: { accountId: string; correlationId: string };
  }): Promise<void> {
    const { organizationId, meetingId, templateId, resolved, actor } = input;
    const requiredSteps = resolved.requiredSteps;

    await this.prisma.$transaction(async (tx) => {
      // Guard against a duplicate post-create (idempotent retry): if rows already
      // exist for this meeting, the selection was already recorded — no-op.
      const existing = await tx.meetingRequiredStep.count({ where: { meetingId } });
      if (existing > 0) return;

      if (requiredSteps.length > 0) {
        await tx.meetingRequiredStep.createMany({
          data: requiredSteps.map((stepType) => ({
            organizationId,
            meetingId,
            stepType,
            status: 'PENDING' as const,
            correlationId: actor.correlationId,
          })),
          skipDuplicates: true,
        });
      }

      await this.auditRepo.create(
        {
          ...TemplateEvents.selected({
            organizationId,
            actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
            meetingId,
            templateId,
            vertical: resolved.vertical,
            requiredSteps: [...requiredSteps],
            correlationId: actor.correlationId,
          }),
          organizationId,
        },
        tx,
      );
    });
  }

  /** Convenience used by the interceptor — pulls the attribution from the actor. */
  async applyFromActor(
    actor: RequestActor,
    organizationId: string,
    meetingId: string,
    templateId: string,
    resolved: ResolvedTemplateConfig,
  ): Promise<void> {
    await this.onMeetingCreatedFromTemplate({
      organizationId,
      meetingId,
      templateId,
      resolved,
      actor: { accountId: actor.accountId, correlationId: actor.correlationId },
    });
  }
}
