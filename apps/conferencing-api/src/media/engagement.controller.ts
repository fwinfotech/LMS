import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator.js';
import { CORRELATION_ID_HEADER } from '../correlation-id.middleware.js';
import {
  AnswerQuestionDto,
  AskQuestionDto,
  CastVoteDto,
  ClosePollDto,
  DismissQuestionDto,
  OpenPollDto,
  PollDto,
  PollListDto,
  QaQuestionDto,
  QaQuestionListDto,
  ReactionReceiptDto,
  SendReactionDto,
  UpvoteQuestionDto,
} from './dto/engagement.dto.js';
import { EngagementService } from './engagement.service.js';
import { ReactionService } from './reaction.service.js';

function correlationOf(req: Request): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  return typeof header === 'string' ? header : '';
}

/** The session token is sent as a Bearer for the room reads (the 027 queue-read pattern). */
function bearerOf(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length);
  }
  return '';
}

/**
 * Feature 038 — the PUBLIC in-session engagement surface (US1 polls/quizzes, US2 Q&A,
 * US3 reactions). `@Public()`, the session token verified in-handler by the service
 * (via ModerationService.resolvePrincipal); never `@OrgScoped` (the 004/005/027
 * pattern). Default-deny on the HOST actions (open/close a poll, answer/dismiss a
 * question) records engagement.action_denied for a non-host caller (FR-001). The
 * participant actions (vote, ask, upvote, react) are session-token actions with NO
 * permission — host-vs-participant authz comes from the token.
 */
@ApiTags('session')
@Controller('session')
export class EngagementController {
  constructor(
    private readonly engagement: EngagementService,
    private readonly reactions: ReactionService,
  ) {}

  // --- US1: polls / quizzes ---------------------------------------------------

  @Public()
  @Get(':meetingId/polls')
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'List the session polls/quizzes — isCorrect/tally hidden while OPEN (FR-004)',
  })
  @ApiOkResponse({ type: PollListDto })
  async listPolls(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
  ): Promise<PollListDto> {
    return this.engagement.listPolls(bearerOf(req), meetingId);
  }

  @Public()
  @Post(':meetingId/polls')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Open a poll/quiz — host/assistant only, default-deny (FR-001)' })
  @ApiCreatedResponse({ type: PollDto })
  async openPoll(
    @Param('meetingId') meetingId: string,
    @Body() dto: OpenPollDto,
    @Req() req: Request,
  ): Promise<PollDto> {
    return this.engagement.openPoll(meetingId, dto, correlationOf(req));
  }

  @Public()
  @Post(':meetingId/polls/:pollId/close')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pollId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Close a poll — host/assistant, per-row CAS; reveals results (FR-003/FR-004)',
  })
  @ApiOkResponse({ type: PollDto })
  async closePoll(
    @Param('meetingId') meetingId: string,
    @Param('pollId') pollId: string,
    @Body() dto: ClosePollDto,
    @Req() req: Request,
  ): Promise<PollDto> {
    return this.engagement.closePoll(meetingId, pollId, dto.sessionToken, correlationOf(req));
  }

  @Public()
  @Post(':meetingId/polls/:pollId/votes')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'pollId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary:
      'Cast ONE vote — one per identity (409 ALREADY_VOTED), only while OPEN (FR-002/FR-003)',
  })
  @ApiCreatedResponse({ type: PollDto })
  async castVote(
    @Param('meetingId') meetingId: string,
    @Param('pollId') pollId: string,
    @Body() dto: CastVoteDto,
    @Req() req: Request,
  ): Promise<PollDto> {
    return this.engagement.castVote(
      meetingId,
      pollId,
      dto.sessionToken,
      dto.pollOptionId,
      correlationOf(req),
    );
  }

  // --- US2: Q&A ---------------------------------------------------------------

  @Public()
  @Get(':meetingId/questions')
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'List the Q&A questions — top by upvotes then newest (FR-005)' })
  @ApiOkResponse({ type: QaQuestionListDto })
  async listQuestions(
    @Param('meetingId') meetingId: string,
    @Req() req: Request,
  ): Promise<QaQuestionListDto> {
    return this.engagement.listQuestions(bearerOf(req), meetingId);
  }

  @Public()
  @Post(':meetingId/questions')
  @HttpCode(HttpStatus.CREATED)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Ask a Q&A question — any participant (FR-005)' })
  @ApiCreatedResponse({ type: QaQuestionDto })
  async askQuestion(
    @Param('meetingId') meetingId: string,
    @Body() dto: AskQuestionDto,
    @Req() req: Request,
  ): Promise<QaQuestionDto> {
    return this.engagement.askQuestion(meetingId, dto, correlationOf(req));
  }

  @Public()
  @Post(':meetingId/questions/:questionId/upvote')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'questionId', type: 'string', format: 'uuid' })
  @ApiOperation({
    summary: 'Upvote a question — one per identity (409 ALREADY_UPVOTED), idempotent (FR-005)',
  })
  @ApiOkResponse({ type: QaQuestionDto })
  async upvoteQuestion(
    @Param('meetingId') meetingId: string,
    @Param('questionId') questionId: string,
    @Body() dto: UpvoteQuestionDto,
    @Req() req: Request,
  ): Promise<QaQuestionDto> {
    return this.engagement.upvoteQuestion(
      meetingId,
      questionId,
      dto.sessionToken,
      correlationOf(req),
    );
  }

  @Public()
  @Post(':meetingId/questions/:questionId/answer')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'questionId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Answer a question — host/assistant, per-row CAS (FR-005)' })
  @ApiOkResponse({ type: QaQuestionDto })
  async answerQuestion(
    @Param('meetingId') meetingId: string,
    @Param('questionId') questionId: string,
    @Body() dto: AnswerQuestionDto,
    @Req() req: Request,
  ): Promise<QaQuestionDto> {
    return this.engagement.answerQuestion(
      meetingId,
      questionId,
      dto.sessionToken,
      dto.answerText,
      correlationOf(req),
    );
  }

  @Public()
  @Post(':meetingId/questions/:questionId/dismiss')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'questionId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Dismiss a question — host/assistant, per-row CAS (FR-005)' })
  @ApiOkResponse({ type: QaQuestionDto })
  async dismissQuestion(
    @Param('meetingId') meetingId: string,
    @Param('questionId') questionId: string,
    @Body() dto: DismissQuestionDto,
    @Req() req: Request,
  ): Promise<QaQuestionDto> {
    return this.engagement.dismissQuestion(
      meetingId,
      questionId,
      dto.sessionToken,
      correlationOf(req),
    );
  }

  // --- US3: reactions ---------------------------------------------------------

  @Public()
  @Post(':meetingId/reactions')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'meetingId', type: 'string', format: 'uuid' })
  @ApiOperation({ summary: 'Send a reaction — rate-limited (429), aggregate-only (FR-006)' })
  @ApiOkResponse({ type: ReactionReceiptDto })
  async react(
    @Param('meetingId') meetingId: string,
    @Body() dto: SendReactionDto,
    @Req() req: Request,
  ): Promise<ReactionReceiptDto> {
    return this.reactions.react(meetingId, dto.reaction, dto.sessionToken, correlationOf(req));
  }
}
