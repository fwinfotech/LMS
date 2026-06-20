import type { Program } from './program';

/** A prerequisite edge as persisted (member→member, both endpoints are member course ids). */
export interface ProgramPrerequisiteRow {
  readonly courseId: string;
  readonly requiresCourseId: string;
}

/** A competency + the member courses that confer it. */
export interface ProgramCompetencyRow {
  readonly id: string;
  readonly name: string;
  readonly courseIds: string[];
}

/** Full program read used for gating/progress (the aggregate + its prereqs + competencies). */
export interface ProgramDetail {
  readonly program: Program;
  readonly prerequisites: ProgramPrerequisiteRow[];
  readonly competencies: ProgramCompetencyRow[];
}

/** A program enrollment as seen by the application layer. */
export interface ProgramEnrollmentSnapshot {
  readonly id: string;
  readonly tenantId: string;
  readonly programId: string;
  readonly learnerId: string;
  readonly status: 'active' | 'withdrawn';
  readonly enrolledAt: Date;
}

/** A program credential as seen by the application layer. */
export interface ProgramCredentialSnapshot {
  readonly id: string;
  readonly tenantId: string;
  readonly programId: string;
  readonly learnerId: string;
  readonly serial: string;
  readonly issuedAt: Date;
}

/**
 * Persistence port for the Program aggregate + its members/prerequisites/competencies. All reads carry
 * `tenantId` (Art. IV). The publish write appends `ProgramPublished` to the outbox in the same tx.
 */
export interface ProgramRepositoryPort {
  create(program: Program): Promise<void>;
  /** Persist metadata + lifecycle changes; appends pending events (e.g. ProgramPublished) to the outbox. */
  save(program: Program): Promise<void>;
  findById(tenantId: string, id: string): Promise<Program | null>;
  findDetail(tenantId: string, id: string): Promise<ProgramDetail | null>;
  /** Replace the ordered member set (draft programs only — the service guards lifecycle). */
  replaceMembers(
    tenantId: string,
    programId: string,
    members: readonly { courseId: string; position: number; required: boolean }[],
  ): Promise<void>;
  replacePrerequisites(
    tenantId: string,
    programId: string,
    edges: readonly ProgramPrerequisiteRow[],
  ): Promise<void>;
  replaceCompetencies(
    tenantId: string,
    programId: string,
    competencies: readonly { name: string; courseIds: string[] }[],
  ): Promise<void>;
  /** Find every program (id + required member set) whose member set contains the given course. */
  findProgramsContainingCourse(tenantId: string, courseId: string): Promise<ProgramDetail[]>;
}

export interface ProgramEnrollmentRepositoryPort {
  findByLearnerProgram(
    tenantId: string,
    programId: string,
    learnerId: string,
  ): Promise<ProgramEnrollmentSnapshot | null>;
  /** Insert; on the (tenant, program, learner) unique conflict, return the winning row. */
  create(input: {
    id: string;
    tenantId: string;
    programId: string;
    learnerId: string;
    enrolledAt: Date;
  }): Promise<ProgramEnrollmentSnapshot>;
}

export interface ProgramCredentialRepositoryPort {
  findByLearnerProgram(
    tenantId: string,
    programId: string,
    learnerId: string,
  ): Promise<ProgramCredentialSnapshot | null>;
  /** Public verification — unscoped by tenant (the serial is the only secret). */
  findBySerial(serial: string): Promise<ProgramCredentialSnapshot | null>;
  listByLearner(tenantId: string, learnerId: string): Promise<ProgramCredentialSnapshot[]>;
  /**
   * Insert the credential AND append `ProgramCompleted` to the outbox in one tx, on first issue only. On
   * the (tenant, program, learner) unique conflict, return the winning row WITHOUT a second event.
   */
  create(input: {
    id: string;
    tenantId: string;
    programId: string;
    learnerId: string;
    serial: string;
    issuedAt: Date;
  }): Promise<{ credential: ProgramCredentialSnapshot; created: boolean }>;
}

/** Minimal course read for member validation (FR-002): exists + published + same tenant. */
export interface CourseLookupPort {
  /** True iff the course exists, is published, and belongs to `tenantId`. */
  isPublishedInTenant(tenantId: string, courseId: string): Promise<boolean>;
}

/** Reads 034's CourseCompletion latch — the single source of "course done" (FR-009). */
export interface CourseCompletionPort {
  completedCourseIds(tenantId: string, learnerId: string): Promise<Set<string>>;
}

/** Routes a per-course grant through 015's authority (FR-007 — never bypasses it). */
export interface EnrollmentGrantPort {
  grant(tenantId: string, learnerId: string, courseId: string): Promise<void>;
}
