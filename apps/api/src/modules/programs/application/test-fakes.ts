import type { AuditRecord, AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import type {
  CourseCompletionPort,
  CourseLookupPort,
  EnrollmentGrantPort,
  ProgramCredentialRepositoryPort,
  ProgramCredentialSnapshot,
  ProgramDetail,
  ProgramEnrollmentRepositoryPort,
  ProgramEnrollmentSnapshot,
  ProgramPrerequisiteRow,
  ProgramRepositoryPort,
} from '../domain/ports';
import { Program } from '../domain/program';

/** Deterministic id generator + clock for unit tests. */
export const fixedClock = (iso = '2026-06-20T10:00:00.000Z'): Clock => ({
  now: () => new Date(iso),
});

export const seqIds = (): IdGenerator => {
  let n = 0;
  return { uuid: () => `id-${++n}` };
};

export class FakeAudit implements AuditRecordPort {
  readonly records: AuditRecord[] = [];
  async record(r: AuditRecord): Promise<void> {
    this.records.push(r);
  }
}

export class FakeCourseLookup implements CourseLookupPort {
  constructor(private readonly eligible: Set<string> = new Set()) {}
  allow(...ids: string[]): this {
    ids.forEach((i) => this.eligible.add(i));
    return this;
  }
  async isPublishedInTenant(_tenantId: string, courseId: string): Promise<boolean> {
    return this.eligible.has(courseId);
  }
}

export class FakeCompletion implements CourseCompletionPort {
  // tenant|learner -> set of completed course ids
  private readonly done = new Map<string, Set<string>>();
  private key(t: string, l: string): string {
    return `${t}|${l}`;
  }
  complete(tenantId: string, learnerId: string, ...courseIds: string[]): this {
    const set = this.done.get(this.key(tenantId, learnerId)) ?? new Set<string>();
    courseIds.forEach((c) => set.add(c));
    this.done.set(this.key(tenantId, learnerId), set);
    return this;
  }
  async completedCourseIds(tenantId: string, learnerId: string): Promise<Set<string>> {
    return new Set(this.done.get(this.key(tenantId, learnerId)) ?? []);
  }
}

export class FakeGrant implements EnrollmentGrantPort {
  readonly granted: { tenantId: string; learnerId: string; courseId: string }[] = [];
  async grant(tenantId: string, learnerId: string, courseId: string): Promise<void> {
    this.granted.push({ tenantId, learnerId, courseId });
  }
  get courseIds(): string[] {
    return this.granted.map((g) => g.courseId);
  }
}

interface StoredProgram {
  program: Program;
  prerequisites: ProgramPrerequisiteRow[];
  competencies: { id: string; name: string; courseIds: string[] }[];
}

export class FakeProgramRepo implements ProgramRepositoryPort {
  readonly store = new Map<string, StoredProgram>();
  private compSeq = 0;

  seed(program: Program, prerequisites: ProgramPrerequisiteRow[] = []): void {
    this.store.set(program.id, { program, prerequisites, competencies: [] });
  }

  async create(program: Program): Promise<void> {
    this.store.set(program.id, { program, prerequisites: [], competencies: [] });
  }
  async save(program: Program): Promise<void> {
    const existing = this.store.get(program.id);
    program.pullEvents(); // drain (the real repo writes them to the outbox)
    this.store.set(program.id, {
      program,
      prerequisites: existing?.prerequisites ?? [],
      competencies: existing?.competencies ?? [],
    });
  }
  async findById(tenantId: string, id: string): Promise<Program | null> {
    const s = this.store.get(id);
    return s && s.program.tenantId === tenantId ? s.program : null;
  }
  async findDetail(tenantId: string, id: string): Promise<ProgramDetail | null> {
    const s = this.store.get(id);
    if (!s || s.program.tenantId !== tenantId) return null;
    return {
      program: s.program,
      prerequisites: s.prerequisites,
      competencies: s.competencies,
    };
  }
  async replaceMembers(
    _tenantId: string,
    programId: string,
    members: readonly { courseId: string; position: number; required: boolean }[],
  ): Promise<void> {
    const s = this.store.get(programId);
    if (s)
      s.program.setMembers(members.map((m) => ({ courseId: m.courseId, required: m.required })));
  }
  async replacePrerequisites(
    _tenantId: string,
    programId: string,
    edges: readonly ProgramPrerequisiteRow[],
  ): Promise<void> {
    const s = this.store.get(programId);
    if (s) s.prerequisites = edges.map((e) => ({ ...e }));
  }
  async replaceCompetencies(
    _tenantId: string,
    programId: string,
    competencies: readonly { name: string; courseIds: string[] }[],
  ): Promise<void> {
    const s = this.store.get(programId);
    if (s) {
      s.competencies = competencies.map((c) => ({
        id: `comp-${++this.compSeq}`,
        name: c.name,
        courseIds: [...c.courseIds],
      }));
    }
  }
  async findProgramsContainingCourse(tenantId: string, courseId: string): Promise<ProgramDetail[]> {
    const out: ProgramDetail[] = [];
    for (const s of this.store.values()) {
      if (s.program.tenantId === tenantId && s.program.memberCourseIds.includes(courseId)) {
        out.push({
          program: s.program,
          prerequisites: s.prerequisites,
          competencies: s.competencies,
        });
      }
    }
    return out;
  }
}

export class FakeEnrollmentRepo implements ProgramEnrollmentRepositoryPort {
  readonly rows: ProgramEnrollmentSnapshot[] = [];
  private key(t: string, p: string, l: string): string {
    return `${t}|${p}|${l}`;
  }
  async findByLearnerProgram(
    tenantId: string,
    programId: string,
    learnerId: string,
  ): Promise<ProgramEnrollmentSnapshot | null> {
    return (
      this.rows.find(
        (r) =>
          this.key(r.tenantId, r.programId, r.learnerId) ===
          this.key(tenantId, programId, learnerId),
      ) ?? null
    );
  }
  async create(input: {
    id: string;
    tenantId: string;
    programId: string;
    learnerId: string;
    enrolledAt: Date;
  }): Promise<ProgramEnrollmentSnapshot> {
    const existing = await this.findByLearnerProgram(
      input.tenantId,
      input.programId,
      input.learnerId,
    );
    if (existing) return existing; // simulate the unique conflict → return winner
    const row: ProgramEnrollmentSnapshot = { ...input, status: 'active' };
    this.rows.push(row);
    return row;
  }
}

export class FakeCredentialRepo implements ProgramCredentialRepositoryPort {
  readonly rows: ProgramCredentialSnapshot[] = [];
  readonly completedEvents: string[] = []; // programIds for which ProgramCompleted "emitted"
  private key(t: string, p: string, l: string): string {
    return `${t}|${p}|${l}`;
  }
  async findByLearnerProgram(
    tenantId: string,
    programId: string,
    learnerId: string,
  ): Promise<ProgramCredentialSnapshot | null> {
    return (
      this.rows.find(
        (r) =>
          this.key(r.tenantId, r.programId, r.learnerId) ===
          this.key(tenantId, programId, learnerId),
      ) ?? null
    );
  }
  async findBySerial(serial: string): Promise<ProgramCredentialSnapshot | null> {
    return this.rows.find((r) => r.serial === serial) ?? null;
  }
  async listByLearner(tenantId: string, learnerId: string): Promise<ProgramCredentialSnapshot[]> {
    return this.rows
      .filter((r) => r.tenantId === tenantId && r.learnerId === learnerId)
      .sort((a, b) => b.issuedAt.getTime() - a.issuedAt.getTime());
  }
  async create(input: {
    id: string;
    tenantId: string;
    programId: string;
    learnerId: string;
    serial: string;
    issuedAt: Date;
  }): Promise<{ credential: ProgramCredentialSnapshot; created: boolean }> {
    const existing = await this.findByLearnerProgram(
      input.tenantId,
      input.programId,
      input.learnerId,
    );
    if (existing) return { credential: existing, created: false }; // unique conflict → return winner
    const row: ProgramCredentialSnapshot = { ...input };
    this.rows.push(row);
    this.completedEvents.push(input.programId); // one ProgramCompleted on first insert only
    return { credential: row, created: true };
  }
}
