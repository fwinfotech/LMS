import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { PolicyService } from '../../../auth/application/policy.service';
import type {
  BindingRecord,
  BindingRepository,
  CompletionWriteBackPort,
  ContentPackageRecord,
  EnrollmentCheckPort,
  GradebookItemPort,
  GradeWriteBackPort,
  ImportQueuePort,
  JwksVerifierPort,
  LaunchRecord,
  LaunchRepository,
  LearningRecordRepository,
  LessonBlockPort,
  LrsCredentialClaims,
  LrsCredentialPort,
  LtiSignerPort,
  PackageRepository,
  PackageSessionRecord,
  PackageStoragePort,
  PackageUpload,
  PlacementRecord,
  PlacementRepository,
  ScoreRepository,
  ScoreUpsertResult,
  SessionRepository,
  ToolRecord,
  ToolRepository,
} from '../../domain/ports';
import type { ScaledScore } from '../../domain/scaled-score';
import { ContentStandardsService } from '../content-standards.service';

let counter = 0;
export const fixedIds: IdGenerator = { uuid: () => `id-${++counter}` };
export const fixedClock: Clock = { now: () => new Date('2026-06-20T00:00:00.000Z') };
export const resetCounter = (): void => {
  counter = 0;
};

export class FakePackageRepo implements PackageRepository {
  rows = new Map<string, ContentPackageRecord>();
  async create(input: Omit<ContentPackageRecord, 'state' | 'rejectReason'>): Promise<void> {
    this.rows.set(input.id, { ...input, state: 'processing', rejectReason: null });
  }
  async findById(tenantId: string, id: string): Promise<ContentPackageRecord | null> {
    const r = this.rows.get(id);
    return r && r.tenantId === tenantId ? r : null;
  }
  async findByLesson(tenantId: string, lessonId: string): Promise<ContentPackageRecord | null> {
    for (const r of this.rows.values()) {
      if (r.tenantId === tenantId && r.lessonId === lessonId) return r;
    }
    return null;
  }
  async findByIdSystem(id: string): Promise<ContentPackageRecord | null> {
    return this.rows.get(id) ?? null;
  }
  async markReady(
    id: string,
    patch: { lessonId: string; entryHref: string | null; manifest: unknown; graded: boolean },
  ): Promise<void> {
    const r = this.rows.get(id);
    if (r) this.rows.set(id, { ...r, ...patch, state: 'ready' });
  }
  async markRejected(id: string, rejectReason: string): Promise<void> {
    const r = this.rows.get(id);
    if (r) this.rows.set(id, { ...r, state: 'rejected', rejectReason });
  }
}

export class FakeSessionRepo implements SessionRepository {
  rows = new Map<string, PackageSessionRecord>();
  async findOrCreate(input: {
    id: string;
    tenantId: string;
    packageId: string;
    lessonId: string;
    courseId: string;
    learnerId: string;
  }): Promise<PackageSessionRecord> {
    for (const r of this.rows.values()) {
      if (
        r.tenantId === input.tenantId &&
        r.learnerId === input.learnerId &&
        r.lessonId === input.lessonId
      ) {
        return r;
      }
    }
    const created: PackageSessionRecord = {
      id: input.id,
      tenantId: input.tenantId,
      packageId: input.packageId,
      lessonId: input.lessonId,
      courseId: input.courseId,
      learnerId: input.learnerId,
      attemptNumber: 1,
      completionStatus: 'incomplete',
      successStatus: 'unknown',
      scoreScaled: null,
      location: null,
      suspendData: null,
      completedWrittenBack: false,
    };
    this.rows.set(created.id, created);
    return created;
  }
  async findById(tenantId: string, id: string): Promise<PackageSessionRecord | null> {
    const r = this.rows.get(id);
    return r && r.tenantId === tenantId ? r : null;
  }
  async update(
    _tenantId: string,
    id: string,
    patch: Partial<PackageSessionRecord>,
  ): Promise<PackageSessionRecord> {
    const r = this.rows.get(id);
    if (!r) throw new Error('no session');
    const updated = { ...r, ...patch };
    this.rows.set(id, updated);
    return updated;
  }
}

export class FakeLearningRecordRepo implements LearningRecordRepository {
  rows: Array<{ id: string; packageSessionId: string; verbId: string; statement: unknown }> = [];
  async append(input: {
    id: string;
    tenantId: string;
    packageSessionId: string;
    actorMbox: string | null;
    verbId: string;
    statement: unknown;
  }): Promise<void> {
    this.rows.push({
      id: input.id,
      packageSessionId: input.packageSessionId,
      verbId: input.verbId,
      statement: input.statement,
    });
  }
  async listForSession(
    _tenantId: string,
    packageSessionId: string,
  ): Promise<ReadonlyArray<{ verbId: string; statement: unknown }>> {
    return this.rows.filter((r) => r.packageSessionId === packageSessionId);
  }
}

export class FakeToolRepo implements ToolRepository {
  rows = new Map<string, ToolRecord>();
  async create(input: ToolRecord): Promise<void> {
    this.rows.set(input.id, input);
  }
  async findById(tenantId: string, id: string): Promise<ToolRecord | null> {
    const r = this.rows.get(id);
    return r && r.tenantId === tenantId ? r : null;
  }
  async findByIssuerClient(
    tenantId: string,
    issuer: string,
    clientId: string,
  ): Promise<ToolRecord | null> {
    for (const r of this.rows.values()) {
      if (r.tenantId === tenantId && r.issuer === issuer && r.clientId === clientId) return r;
    }
    return null;
  }
}

export class FakePlacementRepo implements PlacementRepository {
  rows = new Map<string, PlacementRecord>();
  async create(input: PlacementRecord): Promise<void> {
    this.rows.set(input.id, input);
  }
  async findById(tenantId: string, id: string): Promise<PlacementRecord | null> {
    const r = this.rows.get(id);
    return r && r.tenantId === tenantId ? r : null;
  }
  async setCustomClaims(tenantId: string, id: string, customClaims: unknown): Promise<void> {
    const r = this.rows.get(id);
    if (r && r.tenantId === tenantId) this.rows.set(id, { ...r, customClaims });
  }
}

export class FakeLaunchRepo implements LaunchRepository {
  rows = new Map<string, LaunchRecord>();
  async create(input: LaunchRecord): Promise<void> {
    this.rows.set(input.id, input);
  }
  async findById(tenantId: string, id: string): Promise<LaunchRecord | null> {
    const r = this.rows.get(id);
    return r && r.tenantId === tenantId ? r : null;
  }
  async findByNonce(nonce: string): Promise<LaunchRecord | null> {
    for (const r of this.rows.values()) if (r.nonce === nonce) return r;
    return null;
  }
  async findByIdSystem(id: string): Promise<LaunchRecord | null> {
    return this.rows.get(id) ?? null;
  }
  async setStatus(tenantId: string, id: string, status: LaunchRecord['status']): Promise<void> {
    const r = this.rows.get(id);
    if (r && r.tenantId === tenantId) this.rows.set(id, { ...r, status });
  }
}

export class FakeBindingRepo implements BindingRepository {
  rows: BindingRecord[] = [];
  async create(input: BindingRecord): Promise<void> {
    this.rows.push(input);
  }
  async find(
    tenantId: string,
    activityType: 'package' | 'tool',
    activityId: string,
  ): Promise<BindingRecord | null> {
    return (
      this.rows.find(
        (r) =>
          r.tenantId === tenantId && r.activityType === activityType && r.activityId === activityId,
      ) ?? null
    );
  }
}

export class FakeScoreRepo implements ScoreRepository {
  rows = new Map<string, { scoreScaled: number; finalized: boolean }>();
  upserts = 0;
  private key(t: string, a: string, g: string): string {
    return `${t}|${a}|${g}`;
  }
  async upsert(input: {
    id: string;
    tenantId: string;
    attemptId: string;
    gradebookItemId: string;
    scoreScaled: number;
  }): Promise<ScoreUpsertResult> {
    this.upserts++;
    const k = this.key(input.tenantId, input.attemptId, input.gradebookItemId);
    const existing = this.rows.get(k);
    if (existing) {
      if (existing.finalized && existing.scoreScaled === input.scoreScaled) {
        return { shouldWriteBack: false };
      }
      this.rows.set(k, { scoreScaled: input.scoreScaled, finalized: false });
      return { shouldWriteBack: true };
    }
    this.rows.set(k, { scoreScaled: input.scoreScaled, finalized: false });
    return { shouldWriteBack: true };
  }
  async markFinalized(t: string, a: string, g: string): Promise<void> {
    const k = this.key(t, a, g);
    const r = this.rows.get(k);
    if (r) this.rows.set(k, { ...r, finalized: true });
  }
}

export class FakeStorage implements PackageStoragePort {
  available = true;
  async registerUpload(): Promise<PackageUpload> {
    return { assetId: 'asset-1', uploadUrl: 'https://up.example', fields: {} };
  }
  async isAvailable(): Promise<boolean> {
    return this.available;
  }
  async signDeliveryBase(): Promise<string> {
    return 'https://signed.example/base';
  }
}

export class FakeCompletion implements CompletionWriteBackPort {
  calls: Array<{ courseId: string; lessonId: string }> = [];
  async recordCompletion(_a: unknown, courseId: string, lessonId: string): Promise<void> {
    this.calls.push({ courseId, lessonId });
  }
}

export class FakeGrade implements GradeWriteBackPort {
  calls: Array<{ attemptId: string; gradebookItemId: string; learnerId: string; value: number }> =
    [];
  async writeBack(input: {
    tenantId: string;
    attemptId: string;
    gradebookItemId: string;
    learnerId: string;
    score: ScaledScore;
  }): Promise<void> {
    this.calls.push({
      attemptId: input.attemptId,
      gradebookItemId: input.gradebookItemId,
      learnerId: input.learnerId,
      value: input.score.value,
    });
  }
}

export class FakeGradebook implements GradebookItemPort {
  created: string[] = [];
  existing = new Set<string>();
  async createItem(): Promise<string> {
    const id = `gb-${this.created.length + 1}`;
    this.created.push(id);
    return id;
  }
  async exists(_t: string, id: string): Promise<boolean> {
    return this.existing.has(id);
  }
}

export class FakeSigner implements LtiSignerPort {
  async signIdToken(claims: Record<string, unknown>): Promise<string> {
    return `signed.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  }
}

export class FakeVerifier implements JwksVerifierPort {
  shouldFail = false;
  claims: Record<string, unknown> = {};
  async verify(): Promise<Record<string, unknown>> {
    if (this.shouldFail) throw new Error('bad token');
    return this.claims;
  }
}

export class FakeEnrollment implements EnrollmentCheckPort {
  enrolled = true;
  async isEnrolled(): Promise<boolean> {
    return this.enrolled;
  }
}

export class FakeLessonBlocks implements LessonBlockPort {
  blocks: Array<{ lessonId: string; kind: string; referenceId: string }> = [];
  async appendBlock(input: {
    tenantId: string;
    lessonId: string;
    kind: 'scorm' | 'lti';
    referenceId: string;
  }): Promise<void> {
    this.blocks.push({
      lessonId: input.lessonId,
      kind: input.kind,
      referenceId: input.referenceId,
    });
  }
}

export class FakeImportQueue implements ImportQueuePort {
  enqueued: string[] = [];
  async enqueueImport(packageId: string): Promise<void> {
    this.enqueued.push(packageId);
  }
}

export class FakeLrs implements LrsCredentialPort {
  issued: LrsCredentialClaims[] = [];
  issue(claims: LrsCredentialClaims): string {
    this.issued.push(claims);
    return `lrs.${claims.sessionId}`;
  }
  verify(token: string): LrsCredentialClaims | null {
    const last = this.issued.find((c) => `lrs.${c.sessionId}` === token);
    return last ?? null;
  }
}

export const noAudit = { record: async (): Promise<void> => {} };

export interface Harness {
  service: ContentStandardsService;
  packages: FakePackageRepo;
  sessions: FakeSessionRepo;
  records: FakeLearningRecordRepo;
  tools: FakeToolRepo;
  placements: FakePlacementRepo;
  launches: FakeLaunchRepo;
  bindings: FakeBindingRepo;
  scores: FakeScoreRepo;
  storage: FakeStorage;
  completion: FakeCompletion;
  grades: FakeGrade;
  gradebook: FakeGradebook;
  verifier: FakeVerifier;
  enrollment: FakeEnrollment;
  lessonBlocks: FakeLessonBlocks;
  importQueue: FakeImportQueue;
  lrs: FakeLrs;
}

export const makeHarness = (): Harness => {
  resetCounter();
  const packages = new FakePackageRepo();
  const sessions = new FakeSessionRepo();
  const records = new FakeLearningRecordRepo();
  const tools = new FakeToolRepo();
  const placements = new FakePlacementRepo();
  const launches = new FakeLaunchRepo();
  const bindings = new FakeBindingRepo();
  const scores = new FakeScoreRepo();
  const storage = new FakeStorage();
  const completion = new FakeCompletion();
  const grades = new FakeGrade();
  const gradebook = new FakeGradebook();
  const signer = new FakeSigner();
  const verifier = new FakeVerifier();
  const enrollment = new FakeEnrollment();
  const lessonBlocks = new FakeLessonBlocks();
  const importQueue = new FakeImportQueue();
  const lrs = new FakeLrs();

  const service = new ContentStandardsService(
    packages,
    sessions,
    records,
    tools,
    placements,
    launches,
    bindings,
    scores,
    storage,
    completion,
    grades,
    gradebook,
    signer,
    verifier,
    enrollment,
    lessonBlocks,
    importQueue,
    lrs,
    new PolicyService(),
    fixedIds,
    fixedClock,
    noAudit,
  );

  return {
    service,
    packages,
    sessions,
    records,
    tools,
    placements,
    launches,
    bindings,
    scores,
    storage,
    completion,
    grades,
    gradebook,
    verifier,
    enrollment,
    lessonBlocks,
    importQueue,
    lrs,
  };
};
