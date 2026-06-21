import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  MediaSession,
  Poll,
  PollOption,
  PollState,
  PrismaClient,
  QaQuestion,
} from '@repo/database';
import { Prisma } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { EngagementEvents } from '../audit/engagement-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import type {
  AskQuestionDto,
  OpenPollDto,
  PollDto,
  PollListDto,
  PollOptionDto,
  QaQuestionDto,
  QaQuestionListDto,
} from './dto/engagement.dto.js';
import type {
  PollResultsPayload,
  PollStatePayload,
  QaQuestionPayload,
} from './dto/session-events.dto.js';
import {
  ModerationService,
  type ModerationPrincipal,
} from './moderation.service.js';
import {
  SESSION_REALTIME_PORT,
  type SessionRealtimePort,
} from './session-realtime.port.js';

/**
 * Feature 038 — the in-session ENGAGEMENT service (US1 polls/quizzes + US2 Q&A).
 * Lands on the existing @Public /session control-plane surface (the 005/027
 * precedent): it REUSES ModerationService.resolvePrincipal for the in-handler
 * session-token verification (R6) and the same default-deny seam
 * (isHostToken || callerIsAssistant) for the HOST actions — no new token
 * verification. Raw PrismaClient org-claim scoping (a guest/host token carries no
 * @OrgScoped member request; the 004/005/027 split).
 *
 * Default-deny (FR-001): only a host token OR a host-delegated ASSISTANT may open/
 * close a poll or answer/dismiss a Q&A question; a refused attempt records
 * engagement.action_denied and returns 403. ONE-VOTE-PER-IDENTITY (FR-002): a
 * PollVote is an APPEND-ONLY ledger row uniquely keyed on (poll, identity) — a
 * second vote → 409 ALREADY_VOTED. POLL LIFECYCLE (FR-003): a vote is accepted only
 * while the poll is OPEN (a DRAFT/CLOSED poll → 409 POLL_NOT_OPEN); transitions are
 * per-row CAS. QUIZ CORRECTNESS (FR-004): PollOption.isCorrect is NEVER disclosed
 * while OPEN — the projections strip it until CLOSED. Reactions are a SEPARATE
 * service (ReactionService). Every committed write re-emits a push-only delta
 * through SESSION_REALTIME_PORT (no mutations on the socket; no-op when disabled).
 */
@Injectable()
export class EngagementService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    private readonly moderation: ModerationService,
    @Inject(SESSION_REALTIME_PORT)
    private readonly realtime: SessionRealtimePort,
  ) {}

  // --- US1: polls / quizzes ---------------------------------------------------

  /** The whole room reads the live polls (OPEN/CLOSED). isCorrect/tally hidden while OPEN. */
  async listPolls(sessionToken: string, meetingId: string): Promise<PollListDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    const polls = await this.prisma.poll.findMany({
      where: {
        organizationId: principal.organizationId,
        mediaSessionId: session.id,
      },
      orderBy: { createdAt: 'asc' },
      include: { options: { orderBy: { ordinal: 'asc' } } },
    });
    const dtos = await Promise.all(
      polls.map((p) => this.toPollDto(p, p.options, principal.resolvedIdentityKey)),
    );
    return { meetingId, polls: dtos };
  }

  /** A host opens a poll/quiz (FR-001). Default-deny; created already OPEN for voting. */
  async openPoll(
    meetingId: string,
    dto: OpenPollDto,
    correlationId: string,
  ): Promise<PollDto> {
    const ctx = await this.requireHost(dto.sessionToken, meetingId, 'poll_open', correlationId);
    const now = new Date();

    const poll = await this.prisma.$transaction(async (tx) => {
      const created = await tx.poll.create({
        data: {
          organizationId: ctx.principal.organizationId,
          meetingId: ctx.principal.meetingId,
          mediaSessionId: ctx.session.id,
          kind: dto.kind,
          state: 'OPEN',
          prompt: dto.prompt,
          openedByAccountId: ctx.principal.accountId,
          openedAt: now,
          correlationId,
        },
      });
      await tx.pollOption.createMany({
        data: dto.options.map((opt, ordinal) => ({
          organizationId: ctx.principal.organizationId,
          pollId: created.id,
          label: opt.label,
          ordinal,
          isCorrect: dto.kind === 'QUIZ' ? opt.isCorrect ?? false : false,
        })),
      });
      return created;
    });

    const options = await this.prisma.pollOption.findMany({
      where: { pollId: poll.id },
      orderBy: { ordinal: 'asc' },
    });

    await this.audit.record(
      EngagementEvents.pollOpened({
        organizationId: ctx.principal.organizationId,
        actor: ctx.principal.auditActor,
        pollId: poll.id,
        kind: poll.kind,
        optionCount: options.length,
        correlationId,
      }),
    );

    // The whole room learns a poll opened — NEVER the quiz isCorrect (FR-004).
    this.realtime.pollState(meetingId, this.pollStatePayload(poll, options));
    return this.toPollDto(poll, options, ctx.principal.resolvedIdentityKey);
  }

  /** A host closes a poll (FR-003). Default-deny; per-row CAS OPEN → CLOSED; reveals results. */
  async closePoll(
    meetingId: string,
    pollId: string,
    sessionToken: string,
    correlationId: string,
  ): Promise<PollDto> {
    const ctx = await this.requireHost(sessionToken, meetingId, 'poll_close', correlationId);
    const poll = await this.requirePoll(ctx.principal, ctx.session.id, pollId);

    const now = new Date();
    const result = await this.prisma.poll.updateMany({
      where: { id: poll.id, state: 'OPEN' },
      data: { state: 'CLOSED', closedByAccountId: ctx.principal.accountId, closedAt: now },
    });
    if (result.count !== 1) throw pollNotOpen();
    const closed = await this.prisma.poll.findUniqueOrThrow({ where: { id: poll.id } });

    const options = await this.prisma.pollOption.findMany({
      where: { pollId: poll.id },
      orderBy: { ordinal: 'asc' },
    });
    const tally = await this.tallyFor(poll.id);
    const total = Object.values(tally).reduce((a, b) => a + b, 0);

    await this.audit.record(
      EngagementEvents.pollClosed({
        organizationId: ctx.principal.organizationId,
        actor: ctx.principal.auditActor,
        pollId: poll.id,
        kind: closed.kind,
        totalVotes: total,
        tally,
        correlationId,
      }),
    );

    // The whole room learns the poll closed + the results (tally + revealed answers, FR-004).
    this.realtime.pollState(meetingId, this.pollStatePayload(closed, options));
    this.realtime.pollResults(meetingId, this.pollResultsPayload(closed, options, tally, total, now));
    return this.toPollDto(closed, options, ctx.principal.resolvedIdentityKey);
  }

  /**
   * A participant casts ONE vote (FR-002/FR-003). Accepted only while OPEN; the
   * PollVote is an APPEND-ONLY ledger row uniquely keyed on (poll, identity) — a
   * second vote → 409 ALREADY_VOTED.
   */
  async castVote(
    meetingId: string,
    pollId: string,
    sessionToken: string,
    pollOptionId: string,
    correlationId: string,
  ): Promise<PollDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);
    const poll = await this.requirePoll(principal, session.id, pollId);

    if (poll.state !== 'OPEN') throw pollNotOpen();

    // The chosen option must belong to THIS poll (else NOT_FOUND — never cross-poll).
    const option = await this.prisma.pollOption.findFirst({
      where: { id: pollOptionId, pollId: poll.id, organizationId: principal.organizationId },
    });
    if (option === null) throw notFound();

    // The voter's participant row (best-effort attribution; a vote does not require it).
    const self = await this.prisma.participantMediaState.findUnique({
      where: {
        mediaSessionId_resolvedIdentityKey: {
          mediaSessionId: session.id,
          resolvedIdentityKey: principal.resolvedIdentityKey,
        },
      },
    });

    try {
      await this.prisma.pollVote.create({
        data: {
          organizationId: principal.organizationId,
          pollId: poll.id,
          pollOptionId: option.id,
          voterResolvedIdentityKey: principal.resolvedIdentityKey,
          voterAccountId: principal.accountId,
          voterGuestIdentityId: principal.guestIdentityId,
          voterParticipantId: self?.id ?? null,
          correlationId,
        },
      });
    } catch (err) {
      // The @@unique(pollId, voterResolvedIdentityKey) caught a concurrent/duplicate
      // vote → 409 ALREADY_VOTED (idempotency-by-uniqueness, P2002).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw alreadyVoted();
      }
      throw err;
    }

    // A vote is not separately audited (the poll.closed tally is the audited aggregate)
    // and not pushed (the live count is hidden until CLOSED — only the voter's receipt
    // is returned). Return the poll with hasVoted=true (the option choice stays private).
    const options = await this.prisma.pollOption.findMany({
      where: { pollId: poll.id },
      orderBy: { ordinal: 'asc' },
    });
    return this.toPollDto(poll, options, principal.resolvedIdentityKey);
  }

  // --- US2: Q&A ---------------------------------------------------------------

  /** The whole room reads the Q&A questions (top by upvotes, then newest). */
  async listQuestions(
    sessionToken: string,
    meetingId: string,
  ): Promise<QaQuestionListDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    const questions = await this.prisma.qaQuestion.findMany({
      where: { organizationId: principal.organizationId, mediaSessionId: session.id },
      orderBy: [{ upvoteCount: 'desc' }, { createdAt: 'asc' }],
    });
    const upvoted = await this.upvotedSet(
      questions.map((q) => q.id),
      principal.resolvedIdentityKey,
    );
    return {
      meetingId,
      questions: questions.map((q) => this.toQuestionDto(q, upvoted.has(q.id))),
    };
  }

  /** A participant asks a question (FR-005). Any connected/admitted participant may ask. */
  async askQuestion(
    meetingId: string,
    dto: AskQuestionDto,
    correlationId: string,
  ): Promise<QaQuestionDto> {
    const principal = await this.moderation.resolvePrincipal(dto.sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    const self = await this.prisma.participantMediaState.findUnique({
      where: {
        mediaSessionId_resolvedIdentityKey: {
          mediaSessionId: session.id,
          resolvedIdentityKey: principal.resolvedIdentityKey,
        },
      },
    });

    const question = await this.prisma.qaQuestion.create({
      data: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        mediaSessionId: session.id,
        askerResolvedIdentityKey: principal.resolvedIdentityKey,
        askerAccountId: principal.accountId,
        askerGuestIdentityId: principal.guestIdentityId,
        askerParticipantId: self?.id ?? null,
        body: dto.body,
        state: 'OPEN',
        correlationId,
      },
    });

    await this.audit.record(
      EngagementEvents.qaQuestionAsked({
        organizationId: principal.organizationId,
        actor: principal.auditActor,
        qaQuestionId: question.id,
        correlationId,
      }),
    );

    this.realtime.qaQuestion(meetingId, this.qaPayload(question));
    return this.toQuestionDto(question, false);
  }

  /**
   * A participant upvotes a question (FR-005). ONE upvote per identity per question;
   * a duplicate is IDEMPOTENT (returns the current state, never a hard error — but
   * 409 ALREADY_UPVOTED is surfaced so a client can distinguish). The upvote is an
   * APPEND-ONLY ledger row; the denormalized count is incremented in the same tx.
   */
  async upvoteQuestion(
    meetingId: string,
    questionId: string,
    sessionToken: string,
    correlationId: string,
  ): Promise<QaQuestionDto> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);
    const question = await this.requireQuestion(principal, session.id, questionId);

    let updated: QaQuestion;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        await tx.qaUpvote.create({
          data: {
            organizationId: principal.organizationId,
            qaQuestionId: question.id,
            voterResolvedIdentityKey: principal.resolvedIdentityKey,
            voterAccountId: principal.accountId,
            voterGuestIdentityId: principal.guestIdentityId,
            correlationId,
          },
        });
        return tx.qaQuestion.update({
          where: { id: question.id },
          data: { upvoteCount: { increment: 1 } },
        });
      });
    } catch (err) {
      // The @@unique(qaQuestionId, voterResolvedIdentityKey) caught a duplicate upvote
      // → 409 ALREADY_UPVOTED (idempotent-by-uniqueness, P2002).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw alreadyUpvoted();
      }
      throw err;
    }

    this.realtime.qaQuestion(meetingId, this.qaPayload(updated));
    return this.toQuestionDto(updated, true);
  }

  /** A host answers a question (FR-005). Default-deny; per-row CAS OPEN → ANSWERED. */
  async answerQuestion(
    meetingId: string,
    questionId: string,
    sessionToken: string,
    answerText: string,
    correlationId: string,
  ): Promise<QaQuestionDto> {
    const ctx = await this.requireHost(sessionToken, meetingId, 'qa_answer', correlationId);
    const question = await this.requireQuestion(ctx.principal, ctx.session.id, questionId);

    const now = new Date();
    const result = await this.prisma.qaQuestion.updateMany({
      where: { id: question.id, state: 'OPEN' },
      data: {
        state: 'ANSWERED',
        answerText,
        answeredByAccountId: ctx.principal.accountId,
        answeredAt: now,
      },
    });
    if (result.count !== 1) throw questionNotOpen();
    const updated = await this.prisma.qaQuestion.findUniqueOrThrow({ where: { id: question.id } });

    await this.audit.record(
      EngagementEvents.qaAnswered({
        organizationId: ctx.principal.organizationId,
        actor: ctx.principal.auditActor,
        qaQuestionId: question.id,
        upvoteCount: updated.upvoteCount,
        correlationId,
      }),
    );

    this.realtime.qaQuestion(meetingId, this.qaPayload(updated));
    return this.toQuestionDto(updated, false);
  }

  /** A host dismisses a question (FR-005). Default-deny; per-row CAS OPEN → DISMISSED. */
  async dismissQuestion(
    meetingId: string,
    questionId: string,
    sessionToken: string,
    correlationId: string,
  ): Promise<QaQuestionDto> {
    const ctx = await this.requireHost(sessionToken, meetingId, 'qa_dismiss', correlationId);
    const question = await this.requireQuestion(ctx.principal, ctx.session.id, questionId);

    const now = new Date();
    const result = await this.prisma.qaQuestion.updateMany({
      where: { id: question.id, state: 'OPEN' },
      data: {
        state: 'DISMISSED',
        dismissedByAccountId: ctx.principal.accountId,
        dismissedAt: now,
      },
    });
    if (result.count !== 1) throw questionNotOpen();
    const updated = await this.prisma.qaQuestion.findUniqueOrThrow({ where: { id: question.id } });

    await this.audit.record(
      EngagementEvents.qaDismissed({
        organizationId: ctx.principal.organizationId,
        actor: ctx.principal.auditActor,
        qaQuestionId: question.id,
        upvoteCount: updated.upvoteCount,
        correlationId,
      }),
    );

    this.realtime.qaQuestion(meetingId, this.qaPayload(updated));
    return this.toQuestionDto(updated, false);
  }

  // --- internals --------------------------------------------------------------

  /**
   * Resolve the caller, require the live session, and enforce default-deny (host OR
   * host-delegated assistant). On refusal, record engagement.action_denied + throw
   * 403 ENGAGEMENT_NOT_PERMITTED (FR-001).
   */
  private async requireHost(
    sessionToken: string,
    meetingId: string,
    attemptedAction: string,
    correlationId: string,
  ): Promise<{ principal: ModerationPrincipal; session: MediaSession }> {
    const principal = await this.moderation.resolvePrincipal(sessionToken);
    if (principal.meetingId !== meetingId) throw notFound();
    const session = await this.requireSession(principal);

    const permitted =
      principal.isHostToken || (await this.moderation.callerIsAssistant(principal));
    if (!permitted) {
      await this.audit.record(
        EngagementEvents.actionDenied({
          organizationId: principal.organizationId,
          actor: principal.auditActor,
          meetingId: principal.meetingId,
          attemptedAction,
          correlationId,
        }),
      );
      throw notPermitted();
    }
    return { principal, session };
  }

  private async requireSession(principal: ModerationPrincipal): Promise<MediaSession> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: principal.meetingId, organizationId: principal.organizationId },
    });
    if (meeting === null) throw notFound();
    const session = await this.prisma.mediaSession.findFirst({
      where: {
        organizationId: principal.organizationId,
        meetingId: principal.meetingId,
        occurrenceId: principal.occurrenceId,
      },
      orderBy: { startedAt: 'desc' },
    });
    if (session === null) throw notFound();
    return session;
  }

  private async requirePoll(
    principal: ModerationPrincipal,
    mediaSessionId: string,
    pollId: string,
  ): Promise<Poll> {
    const poll = await this.prisma.poll.findFirst({
      where: { id: pollId, mediaSessionId, organizationId: principal.organizationId },
    });
    if (poll === null) throw notFound();
    return poll;
  }

  private async requireQuestion(
    principal: ModerationPrincipal,
    mediaSessionId: string,
    questionId: string,
  ): Promise<QaQuestion> {
    const question = await this.prisma.qaQuestion.findFirst({
      where: { id: questionId, mediaSessionId, organizationId: principal.organizationId },
    });
    if (question === null) throw notFound();
    return question;
  }

  /** The per-option vote tally (optionId → count) for a poll. */
  private async tallyFor(pollId: string): Promise<Record<string, number>> {
    const grouped = await this.prisma.pollVote.groupBy({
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

  /** The set of question ids THIS identity has upvoted (for the hasUpvoted projection). */
  private async upvotedSet(
    questionIds: string[],
    resolvedIdentityKey: string,
  ): Promise<Set<string>> {
    if (questionIds.length === 0) return new Set();
    const rows = await this.prisma.qaUpvote.findMany({
      where: { qaQuestionId: { in: questionIds }, voterResolvedIdentityKey: resolvedIdentityKey },
      select: { qaQuestionId: true },
    });
    return new Set(rows.map((r) => r.qaQuestionId));
  }

  /** Project a poll for a reader. While OPEN: NO isCorrect, NO tally (FR-004). */
  async toPollDto(
    poll: Poll,
    options: PollOption[],
    resolvedIdentityKey: string,
  ): Promise<PollDto> {
    const closed = poll.state === 'CLOSED';
    const tally = closed ? await this.tallyFor(poll.id) : {};
    const hasVoted =
      (await this.prisma.pollVote.findFirst({
        where: { pollId: poll.id, voterResolvedIdentityKey: resolvedIdentityKey },
        select: { id: true },
      })) !== null;

    const optionDtos: PollOptionDto[] = options.map((opt) => ({
      optionId: opt.id,
      label: opt.label,
      ordinal: opt.ordinal,
      // Tally + isCorrect are disclosed ONLY when CLOSED (FR-004).
      ...(closed ? { voteCount: tally[opt.id] ?? 0, isCorrect: opt.isCorrect } : {}),
    }));

    return {
      pollId: poll.id,
      meetingId: poll.meetingId,
      kind: poll.kind,
      state: poll.state,
      prompt: poll.prompt,
      options: optionDtos,
      ...(closed
        ? { totalVotes: Object.values(tally).reduce((a, b) => a + b, 0) }
        : {}),
      hasVoted,
      createdAt: poll.createdAt.toISOString(),
    };
  }

  private toQuestionDto(question: QaQuestion, hasUpvoted: boolean): QaQuestionDto {
    return {
      questionId: question.id,
      meetingId: question.meetingId,
      body: question.body,
      state: question.state,
      upvoteCount: question.upvoteCount,
      ...(question.state === 'ANSWERED' && question.answerText !== null
        ? { answerText: question.answerText }
        : {}),
      hasUpvoted,
      createdAt: question.createdAt.toISOString(),
    };
  }

  /** The OPEN/CLOSED lifecycle payload — NEVER the quiz isCorrect (stripped, FR-004). */
  private pollStatePayload(poll: Poll, options: PollOption[]): PollStatePayload {
    return {
      meetingId: poll.meetingId,
      pollId: poll.id,
      kind: poll.kind,
      state: poll.state as PollState,
      prompt: poll.prompt,
      options: options.map((o) => ({ optionId: o.id, label: o.label, ordinal: o.ordinal })),
      at: new Date().toISOString(),
    };
  }

  /** The CLOSE results payload — the tally + the revealed correct answers (FR-004). */
  private pollResultsPayload(
    poll: Poll,
    options: PollOption[],
    tally: Record<string, number>,
    total: number,
    at: Date,
  ): PollResultsPayload {
    return {
      meetingId: poll.meetingId,
      pollId: poll.id,
      kind: poll.kind,
      totalVotes: total,
      options: options.map((o) => ({
        optionId: o.id,
        label: o.label,
        ordinal: o.ordinal,
        voteCount: tally[o.id] ?? 0,
        isCorrect: o.isCorrect,
      })),
      at: at.toISOString(),
    };
  }

  private qaPayload(question: QaQuestion): QaQuestionPayload {
    return {
      meetingId: question.meetingId,
      questionId: question.id,
      state: question.state,
      body: question.body,
      upvoteCount: question.upvoteCount,
      answerText: question.state === 'ANSWERED' ? question.answerText : null,
      at: new Date().toISOString(),
    };
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}

function notPermitted(): AppException {
  return new AppException(
    HttpStatus.FORBIDDEN,
    'ENGAGEMENT_NOT_PERMITTED',
    'Only the host or a host-delegated assistant may perform this action',
  );
}

function pollNotOpen(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'POLL_NOT_OPEN',
    'This poll is not open for voting',
  );
}

function alreadyVoted(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'ALREADY_VOTED',
    'You have already voted on this poll',
  );
}

function questionNotOpen(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'QUESTION_NOT_OPEN',
    'This question was already answered or dismissed',
  );
}

function alreadyUpvoted(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'ALREADY_UPVOTED',
    'You have already upvoted this question',
  );
}
