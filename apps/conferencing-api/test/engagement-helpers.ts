import { api, type Harness, type TestOrg } from './helpers.js';

/**
 * Feature 038 — REST helpers for the in-session engagement surfaces (US1 polls/
 * quizzes, US2 Q&A, US3 reactions). Mirror the 027 moderation helpers: the @Public
 * session-token-in-body pattern (the bearer for room reads) + the @OrgScoped staff
 * read.
 */

// --- US1: polls / quizzes -----------------------------------------------------

export async function listPolls(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'GET', `/session/${meetingId}/polls`, { token: sessionToken });
}

export async function openPoll(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  input: {
    kind: 'POLL' | 'QUIZ';
    prompt: string;
    options: { label: string; isCorrect?: boolean }[];
  },
) {
  return api(h, 'POST', `/session/${meetingId}/polls`, {
    body: { sessionToken, ...input },
  });
}

export async function closePoll(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  pollId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/polls/${pollId}/close`, {
    body: { sessionToken },
  });
}

export async function castVote(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  pollId: string,
  pollOptionId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/polls/${pollId}/votes`, {
    body: { sessionToken, pollOptionId },
  });
}

// --- US2: Q&A -----------------------------------------------------------------

export async function listQuestions(h: Harness, sessionToken: string, meetingId: string) {
  return api(h, 'GET', `/session/${meetingId}/questions`, { token: sessionToken });
}

export async function askQuestion(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  body: string,
) {
  return api(h, 'POST', `/session/${meetingId}/questions`, {
    body: { sessionToken, body },
  });
}

export async function upvoteQuestion(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  questionId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/questions/${questionId}/upvote`, {
    body: { sessionToken },
  });
}

export async function answerQuestion(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  questionId: string,
  answerText: string,
) {
  return api(h, 'POST', `/session/${meetingId}/questions/${questionId}/answer`, {
    body: { sessionToken, answerText },
  });
}

export async function dismissQuestion(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  questionId: string,
) {
  return api(h, 'POST', `/session/${meetingId}/questions/${questionId}/dismiss`, {
    body: { sessionToken },
  });
}

// --- US3: reactions -----------------------------------------------------------

export async function sendReaction(
  h: Harness,
  sessionToken: string,
  meetingId: string,
  reaction: string,
) {
  return api(h, 'POST', `/session/${meetingId}/reactions`, {
    body: { sessionToken, reaction },
  });
}

// --- staff post-session read (@OrgScoped engagement:manage) -------------------

export async function readEngagementSummary(
  h: Harness,
  org: TestOrg,
  token: string,
  meetingId: string,
) {
  return api(h, 'GET', `/orgs/${org.orgId}/meetings/${meetingId}/engagement`, { token });
}
