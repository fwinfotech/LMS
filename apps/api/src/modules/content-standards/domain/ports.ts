import type { LaunchClaims } from './launch-claims';
import type { PackageStandard } from './package-standard';
import type { ScaledScore } from './scaled-score';

// ---------------------------------------------------------------------------
// Persisted record shapes (rows the repositories round-trip). All tenant-scoped.
// ---------------------------------------------------------------------------

export interface ContentPackageRecord {
  id: string;
  tenantId: string;
  ownerId: string;
  lessonId: string | null;
  courseId: string;
  standard: PackageStandard;
  assetId: string;
  manifest: unknown | null;
  entryHref: string | null;
  graded: boolean;
  state: 'processing' | 'ready' | 'rejected';
  rejectReason: string | null;
}

export interface PackageSessionRecord {
  id: string;
  tenantId: string;
  packageId: string;
  lessonId: string;
  courseId: string;
  learnerId: string;
  attemptNumber: number;
  completionStatus: string;
  successStatus: string;
  scoreScaled: number | null;
  location: string | null;
  suspendData: string | null;
  completedWrittenBack: boolean;
}

export interface ToolRecord {
  id: string;
  tenantId: string;
  issuer: string;
  clientId: string;
  loginUrl: string;
  launchUrl: string;
  deepLinkUrl: string | null;
  jwksUrl: string;
  agsEnabled: boolean;
}

export interface PlacementRecord {
  id: string;
  tenantId: string;
  toolId: string;
  lessonId: string;
  courseId: string;
  resourceLinkId: string;
  customClaims: unknown | null;
}

export interface LaunchRecord {
  id: string;
  tenantId: string;
  placementId: string;
  learnerId: string;
  nonce: string;
  state: string;
  status: 'initiated' | 'launched' | 'rejected';
}

export interface BindingRecord {
  id: string;
  tenantId: string;
  activityType: 'package' | 'tool';
  activityId: string;
  gradebookItemId: string;
  autoCreated: boolean;
}

// ---------------------------------------------------------------------------
// Repository interfaces (implemented by Prisma adapters; tenant-filtered).
// ---------------------------------------------------------------------------

export interface PackageRepository {
  create(
    input: Omit<ContentPackageRecord, 'state' | 'rejectReason'> & {
      state?: 'processing';
    },
  ): Promise<void>;
  findById(tenantId: string, id: string): Promise<ContentPackageRecord | null>;
  /** Resolve the package mapped onto a lesson (for the learner runtime open). */
  findByLesson(tenantId: string, lessonId: string): Promise<ContentPackageRecord | null>;
  /** Used by the import job (no tenant filter — the job runs system-scoped on a packageId). */
  findByIdSystem(id: string): Promise<ContentPackageRecord | null>;
  markReady(
    id: string,
    patch: { lessonId: string; entryHref: string | null; manifest: unknown; graded: boolean },
  ): Promise<void>;
  markRejected(id: string, rejectReason: string): Promise<void>;
}

export interface SessionRepository {
  /** Find or create the current open attempt for (tenant, learner, lesson). Returns the session. */
  findOrCreate(input: {
    id: string;
    tenantId: string;
    packageId: string;
    lessonId: string;
    courseId: string;
    learnerId: string;
  }): Promise<PackageSessionRecord>;
  findById(tenantId: string, id: string): Promise<PackageSessionRecord | null>;
  update(
    tenantId: string,
    id: string,
    patch: Partial<
      Pick<
        PackageSessionRecord,
        | 'completionStatus'
        | 'successStatus'
        | 'scoreScaled'
        | 'location'
        | 'suspendData'
        | 'completedWrittenBack'
      >
    >,
  ): Promise<PackageSessionRecord>;
}

export interface LearningRecordRepository {
  append(input: {
    id: string;
    tenantId: string;
    packageSessionId: string;
    actorMbox: string | null;
    verbId: string;
    statement: unknown;
  }): Promise<void>;
  listForSession(
    tenantId: string,
    packageSessionId: string,
  ): Promise<ReadonlyArray<{ verbId: string; statement: unknown }>>;
}

export interface ToolRepository {
  create(input: ToolRecord): Promise<void>;
  findById(tenantId: string, id: string): Promise<ToolRecord | null>;
  findByIssuerClient(
    tenantId: string,
    issuer: string,
    clientId: string,
  ): Promise<ToolRecord | null>;
}

export interface PlacementRepository {
  create(input: PlacementRecord): Promise<void>;
  findById(tenantId: string, id: string): Promise<PlacementRecord | null>;
  setCustomClaims(tenantId: string, id: string, customClaims: unknown): Promise<void>;
}

export interface LaunchRepository {
  create(input: LaunchRecord): Promise<void>;
  findById(tenantId: string, id: string): Promise<LaunchRecord | null>;
  /** Tenant-agnostic by nonce (the callback proves tenant via the matched launch row). */
  findByNonce(nonce: string): Promise<LaunchRecord | null>;
  /** Tenant-agnostic by id (AGS callback proves tenant via the matched launch row). */
  findByIdSystem(id: string): Promise<LaunchRecord | null>;
  setStatus(tenantId: string, id: string, status: LaunchRecord['status']): Promise<void>;
}

export interface ScoreUpsertResult {
  /** true when this is a new line or a legitimately superseding result → write back via 019. */
  readonly shouldWriteBack: boolean;
}

export interface ScoreRepository {
  /**
   * Idempotent upsert keyed (tenant, attempt, item) (INV-2). A replay of the same score is a no-op
   * (`shouldWriteBack: false`); a new or superseding score sets `shouldWriteBack: true`.
   */
  upsert(input: {
    id: string;
    tenantId: string;
    attemptId: string;
    gradebookItemId: string;
    scoreScaled: number;
  }): Promise<ScoreUpsertResult>;
  markFinalized(tenantId: string, attemptId: string, gradebookItemId: string): Promise<void>;
}

export interface BindingRepository {
  create(input: BindingRecord): Promise<void>;
  find(
    tenantId: string,
    activityType: 'package' | 'tool',
    activityId: string,
  ): Promise<BindingRecord | null>;
}

// ---------------------------------------------------------------------------
// External-boundary ports (adapters wrap 013/016/017/019 + jose/manifest).
// ---------------------------------------------------------------------------

export interface PackageUpload {
  readonly assetId: string;
  readonly uploadUrl: string;
  readonly fields: Record<string, string>;
}

export interface PackageStoragePort {
  /** Register a direct-to-storage upload for the package bytes via 013 (off the request path, FR-004). */
  registerUpload(
    actor: { accountId: string; tenantId: string; role: string },
    input: { filename: string; contentType: string; sizeBytes: number; intentKey?: string },
  ): Promise<PackageUpload>;
  /** True only when the backing 013 asset is `available` (scan-passed) (FR-004/005). */
  isAvailable(
    actor: { accountId: string; tenantId: string; role: string },
    assetId: string,
  ): Promise<boolean>;
  /** A time-limited signed delivery base for the package assets (013, 15-min default). */
  signDeliveryBase(
    actor: { accountId: string; tenantId: string; role: string },
    assetId: string,
  ): Promise<string>;
}

export interface ParsedManifest {
  readonly standard: PackageStandard;
  readonly entryHref: string | null;
  readonly graded: boolean;
  readonly activities: ReadonlyArray<{ id: string; href: string | null; title: string }>;
  readonly raw: unknown;
}

export interface ManifestParserPort {
  /** Parse + Zod-validate an `imsmanifest.xml` / `tincan.xml` into the manifest VO. Throws on malformed. */
  parse(input: { filename: string; content: string }): ParsedManifest;
}

export interface CompletionWriteBackPort {
  /** Calls 016 `ProgressService.recordCompletion` — the single completion path (idempotent, FR-008). */
  recordCompletion(
    actor: { accountId: string; tenantId: string; role: string },
    courseId: string,
    lessonId: string,
  ): Promise<void>;
}

export interface GradeWriteBackPort {
  /** Persist a finalized grade for the bound item via 019; idempotent on (tenant, attempt, item). */
  writeBack(input: {
    tenantId: string;
    attemptId: string;
    gradebookItemId: string;
    learnerId: string;
    score: ScaledScore;
  }): Promise<void>;
}

export interface GradebookItemPort {
  /** Auto-create a 1:1 gradebook item (017 graded item) for a gradable activity. Returns its id. */
  createItem(input: {
    tenantId: string;
    courseId: string;
    ownerId: string;
    title: string;
  }): Promise<string>;
  /** Confirm an instructor-supplied gradebook item exists in this org. */
  exists(tenantId: string, gradebookItemId: string): Promise<boolean>;
}

export interface LtiSignerPort {
  /** RS256-sign the launch id_token with the platform key (secrets manager). Returns the compact JWT. */
  signIdToken(claims: Record<string, unknown>): Promise<string>;
}

export interface JwksVerifierPort {
  /** Verify a tool JWT against the tool's JWKS; returns the validated claims or throws. */
  verify(jwksUrl: string, token: string, audience: string): Promise<Record<string, unknown>>;
}

export interface EnrollmentCheckPort {
  isEnrolled(tenantId: string, learnerId: string, courseId: string): Promise<boolean>;
}

export interface LessonBlockPort {
  /** Append a `scorm`/`lti` content block to a lesson referencing the package/placement id. */
  appendBlock(input: {
    tenantId: string;
    lessonId: string;
    kind: 'scorm' | 'lti';
    referenceId: string;
  }): Promise<void>;
}

export interface ImportQueuePort {
  /** Enqueue the off-request-path import job (idempotent on packageId). */
  enqueueImport(packageId: string): Promise<void>;
}

export interface LrsCredentialClaims {
  readonly tenantId: string;
  readonly learnerId: string;
  readonly sessionId: string;
}

export interface LrsCredentialPort {
  /** Mint a short-lived xAPI LRS credential bound to ONE (tenant, learner, session) (052, FR-007). */
  issue(claims: LrsCredentialClaims, ttlSeconds: number): string;
  /** Verify + decode an LRS credential, or null when forged/expired (rejected, INV-5). */
  verify(token: string, now: Date): LrsCredentialClaims | null;
}

/** Re-export the launch-claims VO type alias for adapters. */
export type { LaunchClaims };
