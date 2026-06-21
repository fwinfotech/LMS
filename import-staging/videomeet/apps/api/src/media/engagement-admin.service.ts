import { HttpStatus, Injectable } from '@nestjs/common';
import type { TenantClient } from '@repo/database';
import { AppException } from '../common/app.exception.js';
import type {
  EngagementSummaryDto,
  PollDto,
  PollOptionDto,
  QaQuestionDto,
  ReactionWindowDto,
} from './dto/engagement.dto.js';

/**
 * Feature 038 — the STAFF post-session engagement read plane. `@OrgScoped` +
 * `TenantPrismaService` + `@RequirePermission('engagement:manage')` (Owner/Admin
 * org-wide + Host own-scope by Meeting.hostAccountId — the session:moderate /
 * attendance:read shape). Reads the polls (CLOSED ones carry full results), the Q&A
 * questions, and the per-window reaction aggregates for one meeting. A foreign
 * :orgId/:meetingId → 404 by construction (tenant isolation, FR-007). PII-minimal:
 * the staff read carries the host-authored display text + counts; reactions are
 * counts-only (reaction-aggregate-only).
 */
@Injectable()
export class EngagementAdminService {
  /**
   * The staff post-session summary for one meeting. HOST own-scope: the meeting must
   * be hosted by this actor (else NOT_FOUND). Reads via the request-scoped tenant
   * client (passed in by the admin controller).
   */
  async summary(
    tenant: TenantClient,
    meetingId: string,
    hostScopeAccountId: string | null,
  ): Promise<EngagementSummaryDto> {
    // HOST own-scope + tenant isolation: the meeting must exist in this org AND
    // (for a HOST) be hosted by this actor.
    const meeting = await tenant.meeting.findFirst({
      where: {
        id: meetingId,
        ...(hostScopeAccountId !== null ? { hostAccountId: hostScopeAccountId } : {}),
      },
      select: { id: true },
    });
    if (meeting === null) throw notFound();

    const polls = await tenant.poll.findMany({
      where: { meetingId },
      orderBy: { createdAt: 'asc' },
      include: { options: { orderBy: { ordinal: 'asc' } } },
    });

    const pollDtos: PollDto[] = [];
    for (const poll of polls) {
      const closed = poll.state === 'CLOSED';
      const tally = closed ? await this.tallyFor(tenant, poll.id) : {};
      const optionDtos: PollOptionDto[] = poll.options.map((opt) => ({
        optionId: opt.id,
        label: opt.label,
        ordinal: opt.ordinal,
        // Staff see results for CLOSED polls only (an OPEN poll's tally is still live).
        ...(closed ? { voteCount: tally[opt.id] ?? 0, isCorrect: opt.isCorrect } : {}),
      }));
      pollDtos.push({
        pollId: poll.id,
        meetingId: poll.meetingId,
        kind: poll.kind,
        state: poll.state,
        prompt: poll.prompt,
        options: optionDtos,
        ...(closed ? { totalVotes: Object.values(tally).reduce((a, b) => a + b, 0) } : {}),
        createdAt: poll.createdAt.toISOString(),
      });
    }

    const questions = await tenant.qaQuestion.findMany({
      where: { meetingId },
      orderBy: [{ upvoteCount: 'desc' }, { createdAt: 'asc' }],
    });
    const questionDtos: QaQuestionDto[] = questions.map((q) => ({
      questionId: q.id,
      meetingId: q.meetingId,
      body: q.body,
      state: q.state,
      upvoteCount: q.upvoteCount,
      ...(q.state === 'ANSWERED' && q.answerText !== null ? { answerText: q.answerText } : {}),
      createdAt: q.createdAt.toISOString(),
    }));

    const windows = await tenant.reactionWindow.findMany({
      where: { meetingId },
      orderBy: { windowStartedAt: 'asc' },
    });
    const reactionDtos: ReactionWindowDto[] = windows.map((w) => ({
      reaction: w.reaction,
      windowStartedAt: w.windowStartedAt.toISOString(),
      count: w.count,
    }));

    return { meetingId, polls: pollDtos, questions: questionDtos, reactions: reactionDtos };
  }

  /** The per-option vote tally (optionId → count) for a poll (via the tenant client). */
  private async tallyFor(
    tenant: TenantClient,
    pollId: string,
  ): Promise<Record<string, number>> {
    const grouped = await tenant.pollVote.groupBy({
      by: ['pollOptionId'],
      where: { pollId },
      _count: { _all: true },
    });
    const tally: Record<string, number> = {};
    for (const row of grouped) {
      tally[row.pollOptionId] = row._count._all;
    }
    return tally;
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
