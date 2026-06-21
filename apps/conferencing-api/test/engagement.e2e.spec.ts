/**
 * Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions). Proven
 * INVARIANTS (named loudly):
 *  - INV-ONE-VOTE-PER-IDENTITY: a second vote by the same identity → 409 ALREADY_VOTED;
 *    PollVote is APPEND-ONLY (a raw UPDATE/DELETE is refused at the DB level).
 *  - INV-POLL-LIFECYCLE: a vote on a DRAFT/CLOSED poll → 409 POLL_NOT_OPEN; results
 *    are correct once CLOSED.
 *  - INV-DEFAULT-DENY: only the host opens/closes a poll + answers/dismisses a question;
 *    a participant → 403 ENGAGEMENT_NOT_PERMITTED + a recorded engagement.action_denied.
 *  - INV-QUIZ-CORRECT-ANSWER-NO-LEAK: PollOption.isCorrect is NEVER disclosed while OPEN;
 *    revealed only on CLOSED.
 *  - INV-QA-IDEMPOTENT: ask one question; one upvote per identity (409 ALREADY_UPVOTED on
 *    a duplicate); host answers/dismisses (per-row CAS).
 *  - INV-REACTION-AGGREGATE-ONLY + INV-REACTION-RATE-LIMITED: reactions persist per-window
 *    aggregates only (no per-participant row) and a per-identity burst is rate-limited (429).
 *  - INV-TENANT-ISOLATED: a foreign org/meeting staff read → 404 by construction.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  answerQuestion,
  askQuestion,
  castVote,
  closePoll,
  dismissQuestion,
  listPolls,
  listQuestions,
  openPoll,
  readEngagementSummary,
  sendReaction,
  upvoteQuestion,
} from './engagement-helpers.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  type CreatedMeeting,
  joinParticipant,
  RecordingSessionRealtimeAdapter,
} from './media-helpers.js';

describe('Feature 038 — in-session engagement', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  beforeEach(() => {
    realtime.pollStates.length = 0;
    realtime.pollResultsCaptured.length = 0;
    realtime.qaQuestionDeltas.length = 0;
    realtime.reactionBursts.length = 0;
  });

  async function room(): Promise<{
    meeting: CreatedMeeting;
    hostToken: string;
    a: { sessionToken: string; participantId: string };
    b: { sessionToken: string; participantId: string };
  }> {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const a = await joinParticipant(h, meeting, `A ${Math.random().toString(36).slice(2, 8)}`);
    const b = await joinParticipant(h, meeting, `B ${Math.random().toString(36).slice(2, 8)}`);
    return { meeting, hostToken, a, b };
  }

  async function openTwoOptionPoll(
    meeting: CreatedMeeting,
    hostToken: string,
    kind: 'POLL' | 'QUIZ' = 'POLL',
  ): Promise<{ pollId: string; optionIds: string[] }> {
    const res = await openPoll(h, hostToken, meeting.id, {
      kind,
      prompt: 'Pick one',
      options: [
        { label: 'Alpha', isCorrect: kind === 'QUIZ' },
        { label: 'Beta', isCorrect: false },
      ],
    });
    expect(res.status).toBe(201);
    const pollId = res.body['pollId'] as string;
    const optionIds = (res.body['options'] as { optionId: string }[]).map((o) => o.optionId);
    return { pollId, optionIds };
  }

  // --- US1: polls / quizzes ---------------------------------------------------

  it('INV-DEFAULT-DENY: only the host opens a poll; a participant → 403 + engagement.action_denied', async () => {
    const { meeting, a } = await room();
    const denied = await openPoll(h, a.sessionToken, meeting.id, {
      kind: 'POLL',
      prompt: 'Sneaky',
      options: [{ label: 'X' }, { label: 'Y' }],
    });
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('ENGAGEMENT_NOT_PERMITTED');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'engagement.action_denied',
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
  });

  it('INV-ONE-VOTE-PER-IDENTITY: a second vote by the same identity → 409 ALREADY_VOTED', async () => {
    const { meeting, hostToken, a } = await room();
    const { pollId, optionIds } = await openTwoOptionPoll(meeting, hostToken);

    const first = await castVote(h, a.sessionToken, meeting.id, pollId, optionIds[0]!);
    expect(first.status).toBe(201);

    const second = await castVote(h, a.sessionToken, meeting.id, pollId, optionIds[1]!);
    expect(second.status).toBe(409);
    expect(second.body['code']).toBe('ALREADY_VOTED');
  });

  it('INV-ONE-VOTE-PER-IDENTITY (append-only): a raw UPDATE/DELETE of a PollVote is refused at the DB level', async () => {
    const { meeting, hostToken, a } = await room();
    const { pollId, optionIds } = await openTwoOptionPoll(meeting, hostToken);
    await castVote(h, a.sessionToken, meeting.id, pollId, optionIds[0]!);
    const vote = await h.prisma.pollVote.findFirstOrThrow({ where: { pollId } });

    await expect(
      h.prisma.pollVote.update({ where: { id: vote.id }, data: { pollOptionId: optionIds[1]! } }),
    ).rejects.toThrow();
    await expect(h.prisma.pollVote.delete({ where: { id: vote.id } })).rejects.toThrow();
  });

  it('INV-POLL-LIFECYCLE + results: a vote on a CLOSED poll → 409 POLL_NOT_OPEN; the tally is correct', async () => {
    const { meeting, hostToken, a, b } = await room();
    const { pollId, optionIds } = await openTwoOptionPoll(meeting, hostToken);

    expect((await castVote(h, a.sessionToken, meeting.id, pollId, optionIds[0]!)).status).toBe(201);
    expect((await castVote(h, b.sessionToken, meeting.id, pollId, optionIds[0]!)).status).toBe(201);

    const closed = await closePoll(h, hostToken, meeting.id, pollId);
    expect(closed.status).toBe(200);
    expect(closed.body['state']).toBe('CLOSED');
    expect(closed.body['totalVotes']).toBe(2);
    const closedOptions = closed.body['options'] as { optionId: string; voteCount: number }[];
    const alpha = closedOptions.find((o) => o.optionId === optionIds[0]);
    expect(alpha?.voteCount).toBe(2);

    // A vote AFTER close is refused.
    const late = await castVote(h, b.sessionToken, meeting.id, pollId, optionIds[1]!);
    expect(late.status).toBe(409);
    expect(late.body['code']).toBe('POLL_NOT_OPEN');

    // The whole room got the results push on close.
    expect(realtime.pollResultsCaptured.some((p) => p.payload.pollId === pollId)).toBe(true);
  });

  it('INV-QUIZ-CORRECT-ANSWER-NO-LEAK: isCorrect is hidden while OPEN and revealed only on CLOSED', async () => {
    const { meeting, hostToken, a } = await room();
    const { pollId, optionIds } = await openTwoOptionPoll(meeting, hostToken, 'QUIZ');

    // While OPEN, a participant read carries NO isCorrect and NO tally (FR-004).
    const openList = await listPolls(h, a.sessionToken, meeting.id);
    const openPollRow = (
      openList.body['polls'] as { pollId: string; options: Record<string, unknown>[] }[]
    ).find((p) => p.pollId === pollId);
    expect(openPollRow).toBeDefined();
    for (const opt of openPollRow!.options) {
      expect('isCorrect' in opt).toBe(false);
      expect('voteCount' in opt).toBe(false);
    }
    // The realtime pollState (open) also never carried isCorrect.
    const openDelta = realtime.pollStates.find((p) => p.payload.pollId === pollId);
    expect(openDelta).toBeDefined();
    expect(JSON.stringify(openDelta!.payload)).not.toMatch(/isCorrect/);

    await castVote(h, a.sessionToken, meeting.id, pollId, optionIds[0]!);
    await closePoll(h, hostToken, meeting.id, pollId);

    // Once CLOSED, isCorrect is revealed.
    const closedList = await listPolls(h, a.sessionToken, meeting.id);
    const closedRow = (
      closedList.body['polls'] as { pollId: string; options: { isCorrect?: boolean }[] }[]
    ).find((p) => p.pollId === pollId);
    expect(closedRow!.options.some((o) => o.isCorrect === true)).toBe(true);
  });

  it('audits poll.opened + poll.closed (the closed tally is the audited aggregate; no per-vote audit)', async () => {
    const { meeting, hostToken, a } = await room();
    const { pollId, optionIds } = await openTwoOptionPoll(meeting, hostToken);
    await castVote(h, a.sessionToken, meeting.id, pollId, optionIds[0]!);
    await closePoll(h, hostToken, meeting.id, pollId);

    const opened = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'poll.opened',
      targetId: pollId,
    });
    const closedEv = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'poll.closed',
      targetId: pollId,
    });
    expect(opened.length).toBe(1);
    expect(closedEv.length).toBe(1);
    expect((closedEv[0]!.newValue as { totalVotes: number }).totalVotes).toBe(1);
  });

  // --- US2: Q&A ---------------------------------------------------------------

  it('INV-QA-IDEMPOTENT: ask a question; one upvote per identity (duplicate → 409 ALREADY_UPVOTED)', async () => {
    const { meeting, a, b } = await room();
    const asked = await askQuestion(h, a.sessionToken, meeting.id, 'What is the homework?');
    expect(asked.status).toBe(201);
    const questionId = asked.body['questionId'] as string;
    expect(asked.body['upvoteCount']).toBe(0);

    const up1 = await upvoteQuestion(h, b.sessionToken, meeting.id, questionId);
    expect(up1.status).toBe(200);
    expect(up1.body['upvoteCount']).toBe(1);

    const dup = await upvoteQuestion(h, b.sessionToken, meeting.id, questionId);
    expect(dup.status).toBe(409);
    expect(dup.body['code']).toBe('ALREADY_UPVOTED');

    // The count did not double-increment.
    const list = await listQuestions(h, a.sessionToken, meeting.id);
    const row = (list.body['questions'] as { questionId: string; upvoteCount: number }[]).find(
      (q) => q.questionId === questionId,
    );
    expect(row?.upvoteCount).toBe(1);
  });

  it('INV-DEFAULT-DENY (Q&A): only the host answers; a participant → 403; host answer + dismiss are per-row CAS', async () => {
    const { meeting, hostToken, a, b } = await room();
    const q1 = (await askQuestion(h, a.sessionToken, meeting.id, 'Q one')).body[
      'questionId'
    ] as string;
    const q2 = (await askQuestion(h, b.sessionToken, meeting.id, 'Q two')).body[
      'questionId'
    ] as string;

    // A participant cannot answer.
    const denied = await answerQuestion(h, a.sessionToken, meeting.id, q1, 'nope');
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('ENGAGEMENT_NOT_PERMITTED');

    // The host answers q1 (per-row — q2 untouched).
    const answered = await answerQuestion(h, hostToken, meeting.id, q1, 'Read chapter 3');
    expect(answered.status).toBe(200);
    expect(answered.body['state']).toBe('ANSWERED');
    expect(answered.body['answerText']).toBe('Read chapter 3');

    // Answering an already-answered question → 409.
    const again = await answerQuestion(h, hostToken, meeting.id, q1, 'again');
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('QUESTION_NOT_OPEN');

    // The host dismisses q2.
    const dismissed = await dismissQuestion(h, hostToken, meeting.id, q2);
    expect(dismissed.status).toBe(200);
    expect(dismissed.body['state']).toBe('DISMISSED');

    const answeredEv = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'qa.answered',
      targetId: q1,
    });
    const dismissedEv = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'qa.dismissed',
      targetId: q2,
    });
    expect(answeredEv.length).toBe(1);
    expect(dismissedEv.length).toBe(1);
  });

  it('INV-QA-IDEMPOTENT (append-only): a raw UPDATE/DELETE of a QaUpvote is refused at the DB level', async () => {
    const { meeting, a, b } = await room();
    const questionId = (await askQuestion(h, a.sessionToken, meeting.id, 'Append-only?')).body[
      'questionId'
    ] as string;
    await upvoteQuestion(h, b.sessionToken, meeting.id, questionId);
    const upvote = await h.prisma.qaUpvote.findFirstOrThrow({
      where: { qaQuestionId: questionId },
    });

    await expect(
      h.prisma.qaUpvote.update({ where: { id: upvote.id }, data: { correlationId: 'tamper' } }),
    ).rejects.toThrow();
    await expect(h.prisma.qaUpvote.delete({ where: { id: upvote.id } })).rejects.toThrow();
  });

  // --- US3: reactions ---------------------------------------------------------

  it('INV-REACTION-AGGREGATE-ONLY + INV-REACTION-RATE-LIMITED: reactions aggregate per window and rate-limit per identity', async () => {
    const { meeting, a } = await room();
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });

    // The default cap is 5/window. Send up to the cap, then the 6th → 429.
    let last: Awaited<ReturnType<typeof sendReaction>> | null = null;
    for (let i = 0; i < 5; i += 1) {
      last = await sendReaction(h, a.sessionToken, meeting.id, 'HEART');
      expect(last.status).toBe(200);
    }
    expect(last!.body['windowCount']).toBe(5);

    const limited = await sendReaction(h, a.sessionToken, meeting.id, 'HEART');
    expect(limited.status).toBe(429);
    expect(limited.body['code']).toBe('REACTION_RATE_LIMITED');

    // AGGREGATE-ONLY: exactly ONE window row exists for (session, HEART) — no per-participant rows.
    const windows = await h.prisma.reactionWindow.findMany({
      where: { mediaSessionId: session.id, reaction: 'HEART' },
    });
    expect(windows.length).toBe(1);
    expect(windows[0]!.count).toBe(5);

    // The room got reaction bursts carrying only the aggregate count (no identity).
    expect(realtime.reactionBursts.length).toBeGreaterThanOrEqual(1);
    for (const burst of realtime.reactionBursts) {
      expect(JSON.stringify(burst.payload)).not.toMatch(/acct:|guest:|participantId/);
    }
  });

  it('reactions are audited as per-window aggregates (reaction.window_aggregated, counts only)', async () => {
    const { meeting, a } = await room();
    await sendReaction(h, a.sessionToken, meeting.id, 'CLAP');
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'reaction.window_aggregated',
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    const newValue = events[0]!.newValue as { reaction: string; count: number };
    expect(typeof newValue.count).toBe('number');
    // PII-free: the aggregate carries the kind + count only.
    expect(JSON.stringify(events[0]!.newValue)).not.toMatch(/acct:|guest:/);
  });

  // --- staff read + tenant isolation ------------------------------------------

  it('staff post-session read returns the polls/Q&A/reactions; CLOSED polls carry results', async () => {
    const { meeting, hostToken, a } = await room();
    const { pollId, optionIds } = await openTwoOptionPoll(meeting, hostToken);
    await castVote(h, a.sessionToken, meeting.id, pollId, optionIds[0]!);
    await closePoll(h, hostToken, meeting.id, pollId);
    await askQuestion(h, a.sessionToken, meeting.id, 'Recap?');
    await sendReaction(h, a.sessionToken, meeting.id, 'THUMBS_UP');

    const summary = await readEngagementSummary(h, org, org.owner.accessToken, meeting.id);
    expect(summary.status).toBe(200);
    expect((summary.body['polls'] as unknown[]).length).toBeGreaterThanOrEqual(1);
    expect((summary.body['questions'] as unknown[]).length).toBeGreaterThanOrEqual(1);
    expect((summary.body['reactions'] as unknown[]).length).toBeGreaterThanOrEqual(1);
    const polls = summary.body['polls'] as { pollId: string; totalVotes?: number }[];
    expect(polls.find((p) => p.pollId === pollId)?.totalVotes).toBe(1);
  });

  it('INV-TENANT-ISOLATED: a foreign org reading another org meeting engagement → 404', async () => {
    const { meeting, hostToken } = await room();
    await openTwoOptionPoll(meeting, hostToken);

    const orgB = await createOrgWithOwner(h);
    // orgB's owner asks for orgA's meeting under orgB's scope → 404 (tenant isolation).
    const cross = await readEngagementSummary(h, orgB, orgB.owner.accessToken, meeting.id);
    expect(cross.status).toBe(404);
  });
});
