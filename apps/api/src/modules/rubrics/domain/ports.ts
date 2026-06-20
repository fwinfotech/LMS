import type { RubricData } from './rubric';
import type { CriterionSelection } from './score-rubric';

export interface RubricGridContent {
  name: string;
  criteria: Array<{
    label: string;
    weight: number;
    position: number;
    levels: Array<{ label: string; points: number; position: number }>;
  }>;
}

export interface RubricRepository {
  create(args: {
    id: string;
    tenantId: string;
    authorId: string;
    grid: RubricGridContent;
    now: Date;
  }): Promise<RubricData>;
  findById(tenantId: string, id: string): Promise<RubricData | null>;
  list(
    tenantId: string,
    page: number,
    pageSize: number,
  ): Promise<{ items: RubricData[]; total: number }>;
  replaceGrid(
    tenantId: string,
    id: string,
    grid: RubricGridContent,
    now: Date,
  ): Promise<RubricData>;
  softDelete(tenantId: string, id: string, now: Date): Promise<void>;
}

/** A grade finalized against a rubric, written atomically with the submission grade (044). */
export interface FinalizeRubricGradeArgs {
  id: string;
  tenantId: string;
  submissionId: string;
  rubricId: string;
  gradedBy: string;
  selections: ReadonlyArray<CriterionSelection & { comment?: string | null }>;
  score: number;
  maxScore: number;
  feedback: string | null;
  now: Date;
}

export interface RubricGradeResult {
  submissionId: string;
  score: number;
  maxScore: number;
  status: string;
  feedback: string | null;
}

export interface RubricAssessmentRepository {
  /**
   * Upsert the RubricAssessment + criterion scores AND apply the grade to the submission in one tx,
   * idempotent on (tenant, submission, rubric) (INV-5). Emits RubricGradeFinalized + audit.
   */
  finalize(args: FinalizeRubricGradeArgs): Promise<RubricGradeResult>;
}
