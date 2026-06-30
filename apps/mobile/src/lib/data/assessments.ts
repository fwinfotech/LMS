/**
 * Assessment view models + defensive mappers + a pure answer model (slice 211). Same never-throw
 * envelope discipline as the other mappers. The take view withholds correct answers (server-enforced);
 * the answer model guards what a learner can submit.
 */
export interface AssessmentListItem {
  id: string;
  title: string;
  published: boolean;
  questionCount: number;
  dueAt: string | null;
}

export interface TakeQuestion {
  id: string;
  position: number;
  type: string;
  prompt: string;
  /** Display choices for MCQ-style questions (empty for free-text/numeric). */
  choices: string[];
  points: number;
}

export interface TakeView {
  id: string;
  courseId: string;
  title: string;
  dueAt: string | null;
  timeLimitMinutes: number | null;
  maxAttempts: number;
  closed: boolean;
  questions: TakeQuestion[];
}

export interface SubmissionView {
  id: string;
  assessmentId: string;
  attemptNumber: number;
  status: string;
  score: number | null;
  maxScore: number | null;
  feedback: string | null;
  submittedAt: string;
}

/** A learner's in-progress answers, keyed by question id. */
export type AnswerMap = Record<string, (number | string)[]>;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function unwrap(body: unknown): unknown {
  if (isRecord(body) && 'data' in body) return body['data'];
  return body;
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function intOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Best-effort display-choice extraction from the untyped `options` of a take question. */
function mapChoices(options: unknown): string[] {
  if (!Array.isArray(options)) return [];
  return options
    .map((o) => {
      if (typeof o === 'string') return o;
      if (isRecord(o)) return str(o['label']) || str(o['text']) || str(o['value']);
      return '';
    })
    .filter((c) => c.length > 0);
}

export function mapAssessmentList(body: unknown): AssessmentListItem[] {
  const d = unwrap(body);
  if (!Array.isArray(d)) return [];
  return d
    .filter(isRecord)
    .map((r) => ({
      id: str(r['id']),
      title: str(r['title']),
      published: r['published'] === true,
      questionCount: intOr(r['questionCount'], 0),
      dueAt: typeof r['dueAt'] === 'string' ? r['dueAt'] : null,
    }))
    .filter((a) => a.id.length > 0);
}

export function mapTake(body: unknown): TakeView {
  const d = unwrap(body);
  const r = isRecord(d) ? d : {};
  const questions = Array.isArray(r['questions'])
    ? r['questions'].filter(isRecord).map((q) => ({
        id: str(q['id']),
        position: intOr(q['position'], 0),
        type: str(q['type']),
        prompt: str(q['prompt']),
        choices: mapChoices(q['options']),
        points: intOr(q['points'], 0),
      }))
    : [];
  return {
    id: str(r['id']),
    courseId: str(r['courseId']),
    title: str(r['title']),
    dueAt: typeof r['dueAt'] === 'string' ? r['dueAt'] : null,
    timeLimitMinutes: numOrNull(r['timeLimitMinutes']),
    maxAttempts: intOr(r['maxAttempts'], 1),
    closed: r['closed'] === true,
    questions,
  };
}

export function mapSubmissions(body: unknown): SubmissionView[] {
  const d = unwrap(body);
  if (!Array.isArray(d)) return [];
  return d
    .filter(isRecord)
    .map((r) => ({
      id: str(r['id']),
      assessmentId: str(r['assessmentId']),
      attemptNumber: intOr(r['attemptNumber'], 0),
      status: str(r['status']),
      score: numOrNull(r['score']),
      maxScore: numOrNull(r['maxScore']),
      feedback: typeof r['feedback'] === 'string' ? r['feedback'] : null,
      submittedAt: str(r['submittedAt']),
    }))
    .filter((s) => s.id.length > 0);
}

// ── Pure answer model ───────────────────────────────────────────────────────────────────────────

/** How many of the take's questions have a non-empty answer. */
export function answeredCount(take: TakeView, answers: AnswerMap): number {
  return take.questions.filter((q) => (answers[q.id]?.length ?? 0) > 0).length;
}

/** Whether the learner may submit: the assessment is open and at least one question is answered. */
export function canSubmit(take: TakeView, answers: AnswerMap): boolean {
  return !take.closed && answeredCount(take, answers) > 0;
}

/**
 * Builds the submission payload — answers ONLY for questions that exist in the take (a stray id from a
 * stale form can never be submitted) and only for answered questions.
 */
export function buildSubmissionAnswers(
  take: TakeView,
  answers: AnswerMap,
): { questionId: string; response: (number | string)[] }[] {
  return take.questions
    .filter((q) => (answers[q.id]?.length ?? 0) > 0)
    .map((q) => ({ questionId: q.id, response: answers[q.id] ?? [] }));
}
