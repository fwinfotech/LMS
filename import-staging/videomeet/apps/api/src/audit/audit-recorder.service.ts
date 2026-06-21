import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import {
  ADMIN_ACTIONS,
  ANALYTICS_ACTIONS,
  ATTENDANCE_ACTIONS,
  AUDIT_SYSTEM_ACTIONS,
  BILLING_ACTIONS,
  BOOKING_ACTIONS,
  BRANDING_ACTIONS,
  BREACH_ACTIONS,
  BREAKOUT_ACTIONS,
  CHAT_ACTIONS,
  CLINICAL_ACTIONS,
  CONSENT_ACTIONS,
  COURSE_ACTIONS,
  CRISIS_ACTIONS,
  ENGAGEMENT_ACTIONS,
  FILE_ACTIONS,
  IDENTITY_ACCESS_ACTIONS,
  IDENTITY_VERIFICATION_ACTIONS,
  INTEGRATION_ACTIONS,
  INTEROP_ACTIONS,
  LEGAL_AGREEMENT_ACTIONS,
  LOBBY_ACTIONS,
  MATTER_ACTIONS,
  MEDIA_ACTIONS,
  MEETING_ACTIONS,
  MEETING_ACCESS_ACTIONS,
  MODERATION_ACTIONS,
  NOTIFICATION_ACTIONS,
  PRIVILEGE_ACTIONS,
  RECORDING_ACTIONS,
  RIGHTS_REQUEST_ACTIONS,
  SCREEN_SHARE_ACTIONS,
  SSO_SCIM_ACTIONS,
  TEMPLATE_ACTIONS,
  TRANSCRIPTION_ACTIONS,
  type AuditEventInput,
  type AuditPort,
} from '@repo/shared';
import { PRISMA } from '../database/database.module.js';
import {
  AuditEventsRepository,
  type PrismaLike,
} from './audit-events.repository.js';

const KNOWN_ACTIONS: ReadonlySet<string> = new Set([
  ...IDENTITY_ACCESS_ACTIONS,
  ...MEETING_ACTIONS,
  ...LOBBY_ACTIONS,
  ...MEDIA_ACTIONS,
  ...SCREEN_SHARE_ACTIONS,
  ...CHAT_ACTIONS,
  ...BREAKOUT_ACTIONS,
  ...RECORDING_ACTIONS,
  // Feature 010 — file & document-workflow actions (file.*) emit through the
  // unchanged recorder and are hash-chained by 009 (T015).
  ...FILE_ACTIONS,
  // Feature 011 — niche-template actions (template.*) emit through the unchanged
  // recorder and are hash-chained by 009 (T013). WITHOUT this every template.*
  // emission throws "Unknown audit action" at runtime.
  ...TEMPLATE_ACTIONS,
  // Feature 012 — consent actions (consent.*) emit through the unchanged recorder and
  // are hash-chained by 009 (T012). WITHOUT this every consent.* emission throws
  // "Unknown audit action" at runtime.
  ...CONSENT_ACTIONS,
  // Feature 013 — attendance actions (attendance.*) emit through the unchanged recorder
  // and are hash-chained by 009 (T002). WITHOUT this every attendance.* emission throws
  // "Unknown audit action" at runtime.
  ...ATTENDANCE_ACTIONS,
  // Feature 014 — admin-console config-write actions (admin.*) emit through the
  // unchanged recorder and are hash-chained by 009. WITHOUT this every admin.*
  // emission throws "Unknown audit action" at runtime, so the in-tx audit write
  // (and therefore the config write it guards) fails.
  ...ADMIN_ACTIONS,
  // Feature 015 — billing & subscription actions (subscription.* / seat.* / addon.* /
  // payment.* / period.*) emit through the unchanged recorder and are hash-chained by
  // 009. WITHOUT this every billing.* emission throws "Unknown audit action" at runtime,
  // so the in-tx audit write (and therefore the commercial write it guards) fails — the
  // no-unaudited-path guarantee (FR-027/SC-010).
  ...BILLING_ACTIONS,
  // Feature 016 — notification actions (notification.*) emit through the unchanged
  // recorder and are hash-chained by 009. WITHOUT this every notification.* emission
  // throws "Unknown audit action" at runtime, so the in-tx audit write (and the config
  // write it guards) fails — the notable-send / no-unaudited-path guarantee.
  ...NOTIFICATION_ACTIONS,
  // Feature 017 — branding config-write actions (branding.*) emit through the unchanged
  // recorder and are hash-chained by 009. WITHOUT this every branding.* emission throws
  // "Unknown audit action" at runtime, so the in-tx audit write (and the config write it
  // guards) fails — the no-unaudited-path guarantee (FR-018).
  ...BRANDING_ACTIONS,
  // Feature 018 — analytics export/denial actions (analytics.*) emit through the unchanged
  // recorder and are hash-chained by 009. WITHOUT this every analytics.* emission throws
  // "Unknown audit action" at runtime, so the audited-export write fails — the no-unaudited-
  // export-path guarantee (FR-016/SC-008).
  ...ANALYTICS_ACTIONS,
  // Feature 019 — integration actions (integration.*) emit through the unchanged
  // recorder and are hash-chained by 009. WITHOUT this every integration.* emission
  // throws "Unknown audit action" at runtime, so the in-tx audit write (and the
  // integration state change it guards) fails — the no-unaudited-path guarantee (FR-024).
  ...INTEGRATION_ACTIONS,
  // Feature 021 — data-principal rights actions (rights_request.*) emit through the
  // unchanged recorder and are hash-chained by 009. WITHOUT this every rights_request.*
  // emission throws "Unknown audit action" at runtime, so the lifecycle write (and the
  // state change it records) fails — the no-unaudited-path guarantee.
  ...RIGHTS_REQUEST_ACTIONS,
  // Feature 022 — personal-data breach actions (breach.*) emit through the unchanged
  // recorder and are hash-chained by 009. WITHOUT this every breach.* emission throws
  // "Unknown audit action" at runtime, so the lifecycle write (and the s.8(6) transition
  // it records) fails — the no-unaudited-path guarantee.
  ...BREACH_ACTIONS,
  // Feature 026 — legal-agreement actions (legal.*) emit through the unchanged recorder
  // and are hash-chained by 009. WITHOUT this every legal.* emission throws "Unknown audit
  // action" at runtime, so the lifecycle/acceptance write fails — the no-unaudited-path
  // guarantee (SC-006).
  ...LEGAL_AGREEMENT_ACTIONS,
  // Feature 027 — in-meeting moderation actions (moderation.*) emit through the unchanged
  // recorder and are hash-chained by 009. WITHOUT this every moderation.* emission throws
  // "Unknown audit action" at runtime, so the in-tx audit write (and the moderation state
  // change it records) fails — the no-unaudited-path guarantee (FR-006).
  ...MODERATION_ACTIONS,
  // Feature 028 — meeting access hardening actions (meeting_access.*) emit through the
  // unchanged recorder and are hash-chained by 009. WITHOUT this every meeting_access.*
  // emission throws "Unknown audit action" at runtime, so the in-tx audit write (and the
  // access state change it records) fails — the no-unaudited-path guarantee (FR-007).
  ...MEETING_ACCESS_ACTIONS,
  // Feature 029 — verified party/witness identity actions (identity_verification.*) emit
  // through the unchanged recorder and are hash-chained by 009. WITHOUT this every
  // identity_verification.* emission throws "Unknown audit action" at runtime, so the audit
  // write (and the verification/join-gate state change it records) fails — the no-unaudited-
  // path guarantee (FR-005).
  ...IDENTITY_VERIFICATION_ACTIONS,
  // Feature 030 — tele-law privilege & evidence actions (privilege.*) emit through the
  // unchanged recorder and are hash-chained by 009. WITHOUT this every privilege.* emission
  // throws "Unknown audit action" at runtime, so the in-tx audit write (and the privilege/
  // seal state change it records) fails — the no-unaudited-path guarantee (FR-007).
  ...PRIVILEGE_ACTIONS,
  // Feature 031 — tele-therapy crisis-safety actions (crisis.*) emit through the unchanged
  // recorder and are hash-chained by 009. WITHOUT this every crisis.* emission throws "Unknown
  // audit action" at runtime, so the in-tx audit write (and the capture/escalation state change
  // it records) fails — the no-unaudited-path guarantee (FR-007). PII-free by construction (the
  // typed crisis-events.ts builders OMIT location text / phone / note).
  ...CRISIS_ACTIONS,
  // Feature 032 — enterprise SSO + SCIM actions (sso.* / scim.*) emit through the
  // unchanged recorder and are hash-chained by 009. WITHOUT this every sso.*/scim.*
  // emission throws "Unknown audit action" at runtime, so the in-tx audit write (and
  // the login/provision/deprovision/config state change it records) fails — the
  // no-unaudited-path guarantee (FR-008). PII-free by construction (the typed
  // sso-scim-events.ts builders carry only ids / mapped role / a sha256 assertionDigest —
  // never the assertion body, email-as-key, or SCIM bearer secret).
  ...SSO_SCIM_ACTIONS,
  // Feature 033 — AI consent & transcription actions (transcription.*) emit through the
  // unchanged recorder and are hash-chained by 009. WITHOUT this every transcription.*
  // emission throws "Unknown audit action" at runtime, so the in-tx audit write (and the
  // transcription/summary/retention state change it records) fails — the no-unaudited-path
  // guarantee (FR-008). PII-free by construction (the typed transcription-events.ts builders
  // carry only ids / outcome / contentHash / reason — NEVER the transcript or summary text).
  ...TRANSCRIPTION_ACTIONS,
  // Feature 034 — public booking + client payment-collection actions (booking.*) emit
  // through the unchanged recorder and are hash-chained by 009. WITHOUT this every booking.*
  // emission throws "Unknown audit action" at runtime, so the in-tx audit write (and the
  // reservation / payment-collection / confirmation / fee / waitlist state change it records)
  // fails — the no-unaudited-path guarantee (FR-008). PII-free by construction (the typed
  // booking-events.ts builders carry only ids / outcome / counts — NEVER card data, NEVER
  // client PII beyond a display-name label).
  ...BOOKING_ACTIONS,
  // Feature 035 — tele-therapy clinical-documentation actions (clinical.*) emit through the
  // unchanged recorder and are hash-chained by 009. WITHOUT this every clinical.* emission
  // throws "Unknown audit action" at runtime, so the create/amend/score/code/access/retention
  // write (and the state change it records) fails — the no-unaudited-path guarantee (INV-4).
  // PII-free by construction (the typed clinical-events.ts builders carry only ids / subjectKey /
  // recordType / contentHash / structuredScore / reason — NEVER the clinical free-text body, the
  // raw screening answers, or a patient name).
  ...CLINICAL_ACTIONS,
  // Feature 036 — tele-law matter/case actions (matter.* / exhibit.* / certification.*) emit
  // through the unchanged recorder and are hash-chained by 009. WITHOUT this every matter.*
  // emission throws "Unknown audit action" at runtime, so the create/link/introduce/certify/
  // bulk-hold write (and the state change it records) fails — the no-unaudited-path guarantee
  // (FR-008). PII-free by construction (the typed matter-events.ts builders carry only ids /
  // references / a sha256 contentHash / a gap-free exhibit number — NEVER a case party's name,
  // the matter title beyond its identity, or any privileged content).
  ...MATTER_ACTIONS,
  // Feature 037 — EDUCATION courses, cohorts & enrollment. The course/cohort/enrollment/
  // completion lifecycle actions; every state change is audited PII-free in the same tx where
  // one exists (FR-009). An unrecognized action throws "Unknown audit action" at runtime, so the
  // create/publish/enroll/withdraw/finalize/issue write (and the state change it records) fails —
  // the no-unaudited-path guarantee. PII-free by construction (the typed courses-events.ts
  // builders carry only ids / outcomes / counts / a credit value / a grade — NEVER a learner's
  // PII beyond a display-name-free id, NEVER a raw certificate verify token).
  ...COURSE_ACTIONS,
  // Feature 038 — in-session engagement (polls/quizzes, Q&A, reactions). The poll lifecycle
  // (poll.opened/poll.closed), the Q&A host lifecycle (qa.question_asked/qa.answered/qa.dismissed),
  // the reaction roll-up (reaction.window_aggregated), and the default-deny refusal
  // (engagement.action_denied) emit through the unchanged recorder and are hash-chained by 009.
  // WITHOUT this every engagement.* emission throws "Unknown audit action" at runtime, so the
  // open/close/answer/dismiss/aggregate write (and the state change it records) fails — the
  // no-unaudited-path guarantee. PII-free by construction (the typed engagement-events.ts builders
  // carry only ids / kind / counts / a tally — NEVER the prompt, an option label, the question
  // body, or the answer text).
  ...ENGAGEMENT_ACTIONS,
  // Feature 039 — vertical interop exports + data import. The export lifecycle
  // (interop.export_requested/completed/failed), the import lifecycle
  // (interop.import_dry_run/applied/failed), and the default-deny denial
  // (interop.access_denied) emit through the unchanged recorder and are hash-chained by 009.
  // WITHOUT this every interop.* emission throws "Unknown audit action" at runtime, so the
  // in-tx audit write (and the export/import job state change it guards) fails — the
  // no-unaudited-path guarantee (FR-004). PII-free by construction (the typed
  // interop-events.ts builders carry only ids / kind / counts / a sha256 contentHash / a
  // reason code — NEVER a patient/learner/client name, an email, a DOB, clinical free-text,
  // or the raw file/CSV bytes).
  ...INTEROP_ACTIONS,
  // Feature 009 — the audit backbone's own system-emitted actions (the
  // verification finding records itself through this recorder, FR-011).
  ...AUDIT_SYSTEM_ACTIONS,
]);

/**
 * FR-043 backstop: payload keys that must never appear in an audit event.
 * The typed constructors already exclude them structurally; this scrub is
 * defense in depth for any future caller.
 */
const FORBIDDEN_KEY = /password|secret|token|recovery|cookie|credential|sessionid/i;

function scrub(
  value: Readonly<Record<string, unknown>> | null | undefined,
): Record<string, unknown> | null {
  if (value === undefined || value === null) return null;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key)) continue;
    out[key] =
      val !== null && typeof val === 'object' && !Array.isArray(val)
        ? scrub(val as Record<string, unknown>)
        : val;
  }
  return out;
}

/**
 * T018 / feature 009 T013 — the single audit recording port (research R10,
 * implements the shared {@link AuditPort}). Joins the caller's transaction when
 * one is passed so the event commits atomically with the state change it
 * records. The forbidden-key scrub runs BEFORE the repository computes the chain
 * hash, so the immutable log never contains a secret and the hash is over the
 * post-scrub content (data-model §3; SC-010). The repository assigns the
 * per-organization hash-chain fields under a per-chain advisory lock (T012) —
 * this AUTOMATICALLY makes every event features 001–008 emit hash-chained
 * WITHOUT the emitter changing (the AuditPort contract is frozen; SC-005/FR-017).
 *
 * Org-stamping rule (data-model.md): when `organizationId` is undefined the
 * recorder resolves the actor's ACTIVE membership so member identity events
 * (lockout, password, MFA) land in US7's org-scoped history; it stays null
 * only when no active membership exists.
 */
@Injectable()
export class AuditRecorder implements AuditPort {
  constructor(
    private readonly repository: AuditEventsRepository,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  async record(event: AuditEventInput, tx?: PrismaLike): Promise<void> {
    if (!KNOWN_ACTIONS.has(event.action)) {
      throw new Error(`Unknown audit action: ${event.action}`);
    }

    const client = tx ?? this.prisma;
    let organizationId: string | null;
    if (event.organizationId !== undefined) {
      organizationId = event.organizationId;
    } else if (
      event.actorAccountId !== undefined &&
      event.actorAccountId !== null
    ) {
      const membership = await client.membership.findFirst({
        where: { accountId: event.actorAccountId, status: 'ACTIVE' },
        select: { organizationId: true },
      });
      organizationId = membership?.organizationId ?? null;
    } else {
      organizationId = null;
    }

    await this.repository.create(
      {
        ...event,
        oldValue: scrub(event.oldValue),
        newValue: scrub(event.newValue),
        organizationId,
      },
      tx,
    );
  }
}
