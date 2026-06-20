import { ScaledScore } from './scaled-score';

export type CompletionStatus = 'incomplete' | 'completed' | 'unknown';
export type SuccessStatus = 'passed' | 'failed' | 'unknown';

/** The normalized run-time state derived from a SCORM cmi commit or an xAPI statement set. */
export interface DerivedRuntimeState {
  readonly completionStatus: CompletionStatus;
  readonly successStatus: SuccessStatus;
  readonly score: ScaledScore | null;
  /** true when the package has reached a terminal completion → triggers the 016 completion write-back */
  readonly completed: boolean;
}

/** A SCORM run-time commit (subset; both 1.2 and 2004 elements, already Zod-validated at the boundary). */
export interface ScormCommit {
  /** SCORM 2004 `cmi.completion_status` */
  readonly completionStatus?: CompletionStatus | undefined;
  /** SCORM 2004 `cmi.success_status` */
  readonly successStatus?: SuccessStatus | undefined;
  /** SCORM 1.2 `cmi.core.lesson_status` (folds into completion + success) */
  readonly lessonStatus?: string | undefined;
  /** SCORM 2004 `cmi.score.scaled` in [-1, 1] */
  readonly scoreScaled?: number | undefined;
  /** SCORM 1.2 `cmi.core.score.raw` / `.max` */
  readonly scoreRaw?: number | undefined;
  readonly scoreMax?: number | undefined;
}

const LESSON_STATUS_COMPLETION: Record<string, CompletionStatus> = {
  completed: 'completed',
  passed: 'completed',
  failed: 'completed',
  incomplete: 'incomplete',
  browsed: 'incomplete',
  'not attempted': 'incomplete',
};

const LESSON_STATUS_SUCCESS: Record<string, SuccessStatus> = {
  passed: 'passed',
  failed: 'failed',
};

/**
 * Derive normalized run-time state from a SCORM commit (052, FR-008/009). SCORM 1.2 collapses completion
 * and success into `cmi.core.lesson_status`; 2004 separates them. Score prefers `scoreScaled`, then a
 * raw/max pair.
 */
export const deriveFromScorm = (c: ScormCommit): DerivedRuntimeState => {
  let completionStatus: CompletionStatus = c.completionStatus ?? 'unknown';
  let successStatus: SuccessStatus = c.successStatus ?? 'unknown';

  if (c.lessonStatus !== undefined) {
    const ls = c.lessonStatus.toLowerCase();
    completionStatus = LESSON_STATUS_COMPLETION[ls] ?? completionStatus;
    successStatus = LESSON_STATUS_SUCCESS[ls] ?? successStatus;
  }

  let score: ScaledScore | null = null;
  if (c.scoreScaled !== undefined) {
    score = ScaledScore.fromScormScaled(c.scoreScaled);
  } else if (c.scoreRaw !== undefined && c.scoreMax !== undefined) {
    score = ScaledScore.fromRawMax(c.scoreRaw, c.scoreMax);
  }

  return {
    completionStatus,
    successStatus,
    score,
    completed: completionStatus === 'completed',
  };
};

/** An xAPI statement verb + optional derived score (already Zod-validated at the boundary). */
export interface XapiSignal {
  readonly verbId: string;
  readonly scoreScaled?: number | undefined;
  readonly success?: boolean | undefined;
}

const VERB_COMPLETED = 'http://adlnet.gov/expapi/verbs/completed';
const VERB_PASSED = 'http://adlnet.gov/expapi/verbs/passed';
const VERB_FAILED = 'http://adlnet.gov/expapi/verbs/failed';
const VERB_SCORED = 'http://adlnet.gov/expapi/verbs/scored';

/**
 * Fold a set of xAPI statements for one attempt into normalized run-time state (052, FR-007). A
 * `completed`/`passed` verb marks completion; `passed`/`failed` set success; any statement carrying a
 * scaled score sets the score (last one wins).
 */
export const deriveFromXapi = (signals: readonly XapiSignal[]): DerivedRuntimeState => {
  let completionStatus: CompletionStatus = 'incomplete';
  let successStatus: SuccessStatus = 'unknown';
  let score: ScaledScore | null = null;

  for (const s of signals) {
    switch (s.verbId) {
      case VERB_COMPLETED:
        completionStatus = 'completed';
        break;
      case VERB_PASSED:
        completionStatus = 'completed';
        successStatus = 'passed';
        break;
      case VERB_FAILED:
        completionStatus = 'completed';
        successStatus = 'failed';
        break;
      case VERB_SCORED:
        break;
    }
    if (s.success === true) successStatus = 'passed';
    if (s.success === false) successStatus = 'failed';
    if (s.scoreScaled !== undefined) score = ScaledScore.fromXapiScaled(s.scoreScaled);
  }

  return {
    completionStatus,
    successStatus,
    score,
    completed: completionStatus === 'completed',
  };
};
