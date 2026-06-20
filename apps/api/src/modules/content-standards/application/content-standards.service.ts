import { Inject, Injectable } from '@nestjs/common';
import {
  type AuditRecordPort,
  type Clock,
  type IdGenerator,
  ValidationFailedError,
} from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import {
  BINDING_REPOSITORY,
  COMPLETION_WRITE_BACK_PORT,
  ENROLLMENT_CHECK_PORT,
  GRADE_WRITE_BACK_PORT,
  GRADEBOOK_ITEM_PORT,
  IMPORT_QUEUE_PORT,
  JWKS_VERIFIER_PORT,
  LAUNCH_REPOSITORY,
  LEARNING_RECORD_REPOSITORY,
  LESSON_BLOCK_PORT,
  LRS_CREDENTIAL_PORT,
  LTI_SIGNER_PORT,
  PACKAGE_REPOSITORY,
  PACKAGE_STORAGE_PORT,
  PLACEMENT_REPOSITORY,
  SCORE_REPOSITORY,
  SESSION_REPOSITORY,
  TOOL_REPOSITORY,
} from '../content-standards.tokens';
import {
  LaunchRejectedError,
  PackageForbiddenError,
  PackageNotFoundError,
  PackageNotPlayableError,
  ScoreUnauthenticatedError,
  ScoreUnboundError,
  SessionNotWritableError,
  ToolAlreadyRegisteredError,
} from '../domain/errors';
import { AgsScoreSchema, ScormCommitSchema, XapiStatementSchema } from '../domain/external-schemas';
import { LaunchClaims } from '../domain/launch-claims';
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
  LaunchRepository,
  LearningRecordRepository,
  LessonBlockPort,
  LrsCredentialPort,
  LtiSignerPort,
  PackageRepository,
  PackageStoragePort,
  PlacementRepository,
  ScoreRepository,
  SessionRepository,
  ToolRepository,
} from '../domain/ports';
import { deriveFromScorm, deriveFromXapi, type XapiSignal } from '../domain/runtime-derive';
import { ScaledScore } from '../domain/scaled-score';

const LRS_CREDENTIAL_TTL_S = 4 * 60 * 60; // 4h — bounds an open package session's LRS credential

export interface ImportStatusView {
  packageId: string;
  state: 'processing' | 'ready' | 'rejected';
  rejectReason: string | null;
  lessonId: string | null;
}

export interface PlayablePackageView {
  packageId: string;
  standard: string;
  entryHref: string | null;
  signedAssetBaseUrl: string;
  /** the xAPI LRS credential bound to this (tenant, learner, session) — only set for xAPI packages */
  lrsCredential: string | null;
  session: {
    id: string;
    completionStatus: string;
    successStatus: string;
    scoreScaled: number | null;
    location: string | null;
    suspendData: string | null;
  };
}

const principalScope = (a: Principal): { accountId: string; tenantId: string; role: string } => ({
  accountId: a.accountId,
  tenantId: a.tenantId,
  role: a.role,
});

/**
 * The 052 use-case layer (Art. III — pure: no HTTP/SQL/Redis). Orchestrates SCORM/xAPI import + runtime,
 * and LTI 1.3 consumer launch + AGS grade-in, through ports. Every write is tenant- and resource-scoped
 * from the authenticated principal / matched launch, never from client input (Art. IV/V).
 */
@Injectable()
export class ContentStandardsService {
  constructor(
    @Inject(PACKAGE_REPOSITORY) private readonly packages: PackageRepository,
    @Inject(SESSION_REPOSITORY) private readonly sessions: SessionRepository,
    @Inject(LEARNING_RECORD_REPOSITORY) private readonly records: LearningRecordRepository,
    @Inject(TOOL_REPOSITORY) private readonly tools: ToolRepository,
    @Inject(PLACEMENT_REPOSITORY) private readonly placements: PlacementRepository,
    @Inject(LAUNCH_REPOSITORY) private readonly launches: LaunchRepository,
    @Inject(BINDING_REPOSITORY) private readonly bindings: BindingRepository,
    @Inject(SCORE_REPOSITORY) private readonly scores: ScoreRepository,
    @Inject(PACKAGE_STORAGE_PORT) private readonly storage: PackageStoragePort,
    @Inject(COMPLETION_WRITE_BACK_PORT) private readonly completion: CompletionWriteBackPort,
    @Inject(GRADE_WRITE_BACK_PORT) private readonly grades: GradeWriteBackPort,
    @Inject(GRADEBOOK_ITEM_PORT) private readonly gradebook: GradebookItemPort,
    @Inject(LTI_SIGNER_PORT) private readonly signer: LtiSignerPort,
    @Inject(JWKS_VERIFIER_PORT) private readonly verifier: JwksVerifierPort,
    @Inject(ENROLLMENT_CHECK_PORT) private readonly enrollment: EnrollmentCheckPort,
    @Inject(LESSON_BLOCK_PORT) private readonly lessonBlocks: LessonBlockPort,
    @Inject(IMPORT_QUEUE_PORT) private readonly importQueue: ImportQueuePort,
    @Inject(LRS_CREDENTIAL_PORT) private readonly lrsCredentials: LrsCredentialPort,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  // ---- P1: import a package ------------------------------------------------

  async importPackage(
    actor: Principal,
    courseId: string,
    input: { filename: string; contentType: string; sizeBytes: number },
  ): Promise<{ packageId: string; upload: { url: string; fields: Record<string, string> } }> {
    // Resource-scoped authz: only the course owner / org-admin may import into a course (FR-001).
    if (
      !this.policy.canManageResource(actor, { tenantId: actor.tenantId, ownerId: actor.accountId })
    ) {
      throw new PackageForbiddenError();
    }
    const upload = await this.storage.registerUpload(principalScope(actor), {
      filename: input.filename,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
    });
    const packageId = this.ids.uuid();
    await this.packages.create({
      id: packageId,
      tenantId: actor.tenantId,
      ownerId: actor.accountId,
      lessonId: null,
      courseId,
      standard: 'scorm_12', // provisional; the import job derives the real standard from the manifest
      assetId: upload.assetId,
      manifest: null,
      entryHref: null,
      graded: false,
    });
    await this.importQueue.enqueueImport(packageId);
    await this.audit.record({
      action: 'content_package.import.requested',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'content_package',
      resourceId: packageId,
      metadata: { courseId },
      occurredAt: this.clock.now(),
    });
    return { packageId, upload: { url: upload.uploadUrl, fields: upload.fields } };
  }

  async getImportStatus(actor: Principal, packageId: string): Promise<ImportStatusView> {
    const pkg = await this.packages.findById(actor.tenantId, packageId);
    if (!pkg) throw new PackageNotFoundError();
    return {
      packageId: pkg.id,
      state: pkg.state,
      rejectReason: pkg.rejectReason,
      lessonId: pkg.lessonId,
    };
  }

  // ---- P3: register + place an external tool -------------------------------

  async registerTool(
    actor: Principal,
    input: {
      issuer: string;
      clientId: string;
      loginUrl: string;
      launchUrl: string;
      deepLinkUrl?: string | null;
      jwksUrl: string;
      agsEnabled: boolean;
    },
  ): Promise<{ id: string }> {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new PackageForbiddenError('Only an organization admin may register tools');
    }
    const dupe = await this.tools.findByIssuerClient(actor.tenantId, input.issuer, input.clientId);
    if (dupe) throw new ToolAlreadyRegisteredError();
    const id = this.ids.uuid();
    await this.tools.create({
      id,
      tenantId: actor.tenantId,
      issuer: input.issuer,
      clientId: input.clientId,
      loginUrl: input.loginUrl,
      launchUrl: input.launchUrl,
      deepLinkUrl: input.deepLinkUrl ?? null,
      jwksUrl: input.jwksUrl,
      agsEnabled: input.agsEnabled,
    });
    await this.audit.record({
      action: 'external_tool.registered',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'external_tool',
      resourceId: id,
      metadata: { issuer: input.issuer },
      occurredAt: this.clock.now(),
    });
    return { id };
  }

  async placeTool(
    actor: Principal,
    courseId: string,
    lessonId: string,
    input: { toolId: string; gradebookItemId?: string | null },
  ): Promise<{ placementId: string; resourceLinkId: string; gradebookItemId: string | null }> {
    if (
      !this.policy.canManageResource(actor, { tenantId: actor.tenantId, ownerId: actor.accountId })
    ) {
      throw new PackageForbiddenError();
    }
    const tool = await this.tools.findById(actor.tenantId, input.toolId);
    if (!tool) throw new PackageNotFoundError('Tool not found');

    const placementId = this.ids.uuid();
    const resourceLinkId = this.ids.uuid();
    await this.placements.create({
      id: placementId,
      tenantId: actor.tenantId,
      toolId: tool.id,
      lessonId,
      courseId,
      resourceLinkId,
      customClaims: null,
    });
    await this.lessonBlocks.appendBlock({
      tenantId: actor.tenantId,
      lessonId,
      kind: 'lti',
      referenceId: placementId,
    });

    // Gradebook binding: auto-create-or-bind (D11). Bind only when the tool reports scores (AGS) or the
    // instructor supplies an item; an unbound gradable tool would otherwise fail-closed on score-in.
    let gradebookItemId: string | null = null;
    if (input.gradebookItemId != null) {
      const exists = await this.gradebook.exists(actor.tenantId, input.gradebookItemId);
      if (!exists) throw new ValidationFailedError('gradebookItemId does not exist');
      gradebookItemId = input.gradebookItemId;
      await this.createBinding(actor.tenantId, 'tool', placementId, gradebookItemId, false);
    } else if (tool.agsEnabled) {
      gradebookItemId = await this.gradebook.createItem({
        tenantId: actor.tenantId,
        courseId,
        ownerId: actor.accountId,
        title: `LTI: ${tool.issuer}`,
      });
      await this.createBinding(actor.tenantId, 'tool', placementId, gradebookItemId, true);
    }
    return { placementId, resourceLinkId, gradebookItemId };
  }

  private async createBinding(
    tenantId: string,
    activityType: 'package' | 'tool',
    activityId: string,
    gradebookItemId: string,
    autoCreated: boolean,
  ): Promise<void> {
    const binding: BindingRecord = {
      id: this.ids.uuid(),
      tenantId,
      activityType,
      activityId,
      gradebookItemId,
      autoCreated,
    };
    await this.bindings.create(binding);
  }

  // ---- P2: open / commit a package session ---------------------------------

  async openSession(actor: Principal, lessonId: string): Promise<PlayablePackageView> {
    const pkg = await this.packageForLesson(actor.tenantId, lessonId);
    if (!pkg) throw new PackageNotFoundError();
    if (!(await this.enrollment.isEnrolled(actor.tenantId, actor.accountId, pkg.courseId))) {
      throw new PackageForbiddenError('Not enrolled in this course');
    }
    // No-playable-before-clean (INV-4): package must be `ready` AND its 013 asset `available`.
    if (pkg.state !== 'ready') throw new PackageNotPlayableError();
    if (!(await this.storage.isAvailable(principalScope(actor), pkg.assetId))) {
      throw new PackageNotPlayableError('Package asset is not yet available');
    }
    const session = await this.sessions.findOrCreate({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      packageId: pkg.id,
      lessonId,
      courseId: pkg.courseId,
      learnerId: actor.accountId,
    });
    const base = await this.storage.signDeliveryBase(principalScope(actor), pkg.assetId);
    const lrsCredential =
      pkg.standard === 'xapi'
        ? this.lrsCredentials.issue(
            { tenantId: actor.tenantId, learnerId: actor.accountId, sessionId: session.id },
            LRS_CREDENTIAL_TTL_S,
          )
        : null;
    return {
      packageId: pkg.id,
      standard: pkg.standard,
      entryHref: pkg.entryHref,
      signedAssetBaseUrl: base,
      lrsCredential,
      session: {
        id: session.id,
        completionStatus: session.completionStatus,
        successStatus: session.successStatus,
        scoreScaled: session.scoreScaled,
        location: session.location,
        suspendData: session.suspendData,
      },
    };
  }

  async commitRuntime(
    actor: Principal,
    sessionId: string,
    rawPayload: unknown,
  ): Promise<PlayablePackageView['session']> {
    const parsed = ScormCommitSchema.safeParse(rawPayload);
    if (!parsed.success) {
      throw new ValidationFailedError('Invalid runtime payload', [
        { field: 'runtime', message: 'invalid_commit' },
      ]);
    }
    const session = await this.sessions.findById(actor.tenantId, sessionId);
    if (!session) throw new PackageNotFoundError('Session not found');
    // RUNTIME-WRITEBACK-LEARNER-SCOPED (INV): only the owning learner may commit their own session.
    if (session.learnerId !== actor.accountId) {
      throw new PackageForbiddenError('Not the owner of this session');
    }
    const pkg = await this.packages.findById(actor.tenantId, session.packageId);
    if (!pkg || pkg.state !== 'ready') throw new SessionNotWritableError();

    const derived = deriveFromScorm({
      completionStatus: parsed.data.completionStatus,
      successStatus: parsed.data.successStatus,
      lessonStatus: parsed.data.lessonStatus,
      scoreScaled: parsed.data.scoreScaled,
      scoreRaw: parsed.data.scoreRaw,
      scoreMax: parsed.data.scoreMax,
    });

    const updated = await this.sessions.update(actor.tenantId, sessionId, {
      completionStatus: derived.completionStatus,
      successStatus: derived.successStatus,
      ...(derived.score != null ? { scoreScaled: derived.score.value } : {}),
      ...(parsed.data.location !== undefined ? { location: parsed.data.location } : {}),
      ...(parsed.data.suspendData !== undefined ? { suspendData: parsed.data.suspendData } : {}),
    });

    await this.applyTerminalEffects(actor, pkg, session, derived.completed, derived.score);

    return {
      id: updated.id,
      completionStatus: updated.completionStatus,
      successStatus: updated.successStatus,
      scoreScaled: updated.scoreScaled,
      location: updated.location,
      suspendData: updated.suspendData,
    };
  }

  // ---- P2: xAPI statement ingest -------------------------------------------

  async ingestStatement(
    learnerCtx: { tenantId: string; learnerId: string; role: string },
    sessionId: string,
    rawStatement: unknown,
  ): Promise<{ id: string }> {
    const parsed = XapiStatementSchema.safeParse(rawStatement);
    if (!parsed.success) {
      throw new ValidationFailedError('Invalid xAPI statement', [
        { field: 'statement', message: 'invalid_statement' },
      ]);
    }
    const session = await this.sessions.findById(learnerCtx.tenantId, sessionId);
    if (!session) throw new PackageNotFoundError('Session not found');
    // Learner-scoped: the launch credential resolves to the session's learner.
    if (session.learnerId !== learnerCtx.learnerId) {
      throw new ScoreUnauthenticatedError('Statement actor does not own this session');
    }
    const stmtId = parsed.data.id ?? this.ids.uuid();
    await this.records.append({
      id: stmtId,
      tenantId: learnerCtx.tenantId,
      packageSessionId: sessionId,
      actorMbox: parsed.data.actor.mbox ?? null,
      verbId: parsed.data.verb.id,
      statement: parsed.data,
    });

    // Fold the attempt's statements into derived state.
    const all = await this.records.listForSession(learnerCtx.tenantId, sessionId);
    const signals: XapiSignal[] = all.map((r) => toXapiSignal(r.verbId, r.statement));
    const derived = deriveFromXapi(signals);

    const pkg = await this.packages.findById(learnerCtx.tenantId, session.packageId);
    if (!pkg) throw new PackageNotFoundError();
    await this.sessions.update(learnerCtx.tenantId, sessionId, {
      completionStatus: derived.completionStatus,
      successStatus: derived.successStatus,
      ...(derived.score != null ? { scoreScaled: derived.score.value } : {}),
    });
    const actor: Principal = {
      accountId: learnerCtx.learnerId,
      tenantId: learnerCtx.tenantId,
      role: 'learner',
    };
    await this.applyTerminalEffects(actor, pkg, session, derived.completed, derived.score);
    return { id: stmtId };
  }

  // ---- terminal completion + score write-back (shared, idempotent) ---------

  private async applyTerminalEffects(
    actor: Principal,
    pkg: { id: string; courseId: string; lessonId: string | null; graded: boolean },
    session: { id: string; lessonId: string; completedWrittenBack: boolean },
    completed: boolean,
    score: ScaledScore | null,
  ): Promise<void> {
    if (!completed) return;

    // AT-MOST-ONCE-COMPLETION (INV-1): guard by completedWrittenBack + 016's unique index.
    if (!session.completedWrittenBack) {
      await this.completion.recordCompletion(principalScope(actor), pkg.courseId, session.lessonId);
      await this.sessions.update(actor.tenantId, session.id, { completedWrittenBack: true });
    }

    // EXACTLY-ONCE-EFFECTIVE-SCORE (INV-2) + FAIL-CLOSED-BINDING (INV-3).
    if (score != null && pkg.graded) {
      const binding = await this.bindings.find(actor.tenantId, 'package', pkg.id);
      if (!binding) throw new ScoreUnboundError();
      await this.writeScore(
        actor.tenantId,
        session.id,
        binding.gradebookItemId,
        actor.accountId,
        score,
      );
    }
  }

  private async writeScore(
    tenantId: string,
    attemptId: string,
    gradebookItemId: string,
    learnerId: string,
    score: ScaledScore,
  ): Promise<void> {
    // Idempotent upsert keyed (tenant, attempt, item). On a fresh/superseding line, write back via 019.
    const result = await this.scores.upsert({
      id: this.ids.uuid(),
      tenantId,
      attemptId,
      gradebookItemId,
      scoreScaled: score.value,
    });
    if (result.shouldWriteBack) {
      await this.grades.writeBack({ tenantId, attemptId, gradebookItemId, learnerId, score });
      await this.scores.markFinalized(tenantId, attemptId, gradebookItemId);
    }
  }

  // ---- P3: LTI launch ------------------------------------------------------

  async initiateLaunch(
    actor: Principal,
    placementId: string,
  ): Promise<{ launchId: string; redirectUrl: string; state: string; nonce: string }> {
    const placement = await this.placements.findById(actor.tenantId, placementId);
    if (!placement) throw new PackageNotFoundError('Placement not found');
    if (!(await this.enrollment.isEnrolled(actor.tenantId, actor.accountId, placement.courseId))) {
      throw new PackageForbiddenError('Not enrolled in this course');
    }
    const tool = await this.tools.findById(actor.tenantId, placement.toolId);
    if (!tool) throw new PackageNotFoundError('Tool not found');
    const launchId = this.ids.uuid();
    const nonce = this.ids.uuid();
    const state = this.ids.uuid();
    await this.launches.create({
      id: launchId,
      tenantId: actor.tenantId,
      placementId,
      learnerId: actor.accountId,
      nonce,
      state,
      status: 'initiated',
    });
    const redirectUrl = `${tool.loginUrl}?iss=${encodeURIComponent(tool.issuer)}&login_hint=${encodeURIComponent(
      actor.accountId,
    )}&target_link_uri=${encodeURIComponent(tool.launchUrl)}&lti_message_hint=${encodeURIComponent(
      placementId,
    )}&state=${state}&nonce=${nonce}`;
    return { launchId, redirectUrl, state, nonce };
  }

  async issueLaunch(input: {
    state: string;
    nonce: string;
  }): Promise<{ idToken: string; launchUrl: string }> {
    const launch = await this.launches.findByNonce(input.nonce);
    // AUTHENTICATED-LAUNCH-ONLY (INV-5): state+nonce must match a real initiated launch.
    if (!launch || launch.state !== input.state || launch.status !== 'initiated') {
      if (launch) await this.launches.setStatus(launch.tenantId, launch.id, 'rejected');
      throw new LaunchRejectedError();
    }
    const placement = await this.placements.findById(launch.tenantId, launch.placementId);
    const tool = placement ? await this.tools.findById(launch.tenantId, placement.toolId) : null;
    if (!placement || !tool) {
      await this.launches.setStatus(launch.tenantId, launch.id, 'rejected');
      throw new LaunchRejectedError();
    }
    // Build claims ONLY from the persisted launch/placement/principal — never from the client payload.
    const claims = LaunchClaims.forPrincipal({
      sub: launch.learnerId,
      roles: LaunchClaims.rolesFor('learner'),
      contextId: placement.courseId,
      resourceLinkId: placement.resourceLinkId,
      nonce: launch.nonce,
      clientId: tool.clientId,
      issuer: tool.issuer,
      targetLinkUri: tool.launchUrl,
      custom: (placement.customClaims as Record<string, unknown> | null) ?? null,
    });
    const idToken = await this.signer.signIdToken(claims.toIdTokenClaims());
    await this.launches.setStatus(launch.tenantId, launch.id, 'launched');
    return { idToken, launchUrl: tool.launchUrl };
  }

  async acceptDeepLink(
    actor: Principal,
    placementId: string,
    input: { token: string },
  ): Promise<void> {
    // Optional content-selection (FR-012). Verify the tool's signed deep-link response against its
    // registered keyset, then persist the selected content items onto the placement. Tenant-scoped to the
    // authenticated instructor's org (the deep-link flow is instructor-initiated authoring).
    const placement = await this.placements.findById(actor.tenantId, placementId);
    if (!placement) throw new PackageNotFoundError('Placement not found');
    if (
      !this.policy.canManageResource(actor, { tenantId: actor.tenantId, ownerId: actor.accountId })
    ) {
      throw new PackageForbiddenError();
    }
    const tool = await this.tools.findById(actor.tenantId, placement.toolId);
    if (!tool) throw new PackageNotFoundError('Tool not found');
    const claims = await this.verifier.verify(tool.jwksUrl, input.token, tool.clientId);
    const items =
      (claims['https://purl.imsglobal.org/spec/lti-dl/claim/content_items'] as unknown) ?? null;
    await this.placements.setCustomClaims(actor.tenantId, placement.id, items);
  }

  // ---- P3: LTI AGS score-in ------------------------------------------------

  async acceptAgsScore(
    lineItemId: string,
    rawScore: unknown,
    auth: { token: string },
  ): Promise<void> {
    const parsed = AgsScoreSchema.safeParse(rawScore);
    if (!parsed.success) {
      throw new ValidationFailedError('Invalid AGS score', [
        { field: 'score', message: 'invalid_ags' },
      ]);
    }
    // The AGS lineItemId encodes the launch id (attempt) the score is for. Match it to a real launch;
    // the tenant is PROVEN by the matched row, never taken from the (untrusted) caller (INV-6).
    const resolved = await this.launches.findByIdSystem(lineItemId);
    if (!resolved || resolved.status !== 'launched') {
      throw new ScoreUnauthenticatedError();
    }
    const placement = await this.placements.findById(resolved.tenantId, resolved.placementId);
    const tool = placement ? await this.tools.findById(resolved.tenantId, placement.toolId) : null;
    if (!placement || !tool) throw new ScoreUnauthenticatedError();
    // Verify the AGS token against the tool's keyset (signature-validated, INV-5).
    await this.verifier.verify(tool.jwksUrl, auth.token, tool.clientId);

    // FAIL-CLOSED-BINDING (INV-3): the placement must be bound to exactly one gradebook item.
    const binding = await this.bindings.find(resolved.tenantId, 'tool', placement.id);
    if (!binding) {
      await this.audit.record({
        action: 'ags_score.rejected_unbound',
        tenantId: resolved.tenantId,
        resource: 'tool_placement',
        resourceId: placement.id,
        occurredAt: this.clock.now(),
      });
      throw new ScoreUnboundError();
    }
    const score = ScaledScore.fromAgs(parsed.data.scoreGiven, parsed.data.scoreMaximum);
    await this.writeScore(
      resolved.tenantId,
      resolved.id,
      binding.gradebookItemId,
      resolved.learnerId,
      score,
    );
  }

  // ---- helpers -------------------------------------------------------------

  private async packageForLesson(
    tenantId: string,
    lessonId: string,
  ): Promise<ContentPackageRecord | null> {
    return this.packages.findByLesson(tenantId, lessonId);
  }
}

/** Reduce a stored xAPI statement to the derivation signal (verb + optional success/score). */
const toXapiSignal = (verbId: string, statement: unknown): XapiSignal => {
  const s = (statement ?? {}) as { result?: { success?: boolean; score?: { scaled?: number } } };
  const result: XapiSignal = { verbId };
  if (typeof s.result?.success === 'boolean') {
    return {
      verbId,
      success: s.result.success,
      ...(typeof s.result?.score?.scaled === 'number'
        ? { scoreScaled: s.result.score.scaled }
        : {}),
    };
  }
  if (typeof s.result?.score?.scaled === 'number') {
    return { verbId, scoreScaled: s.result.score.scaled };
  }
  return result;
};
