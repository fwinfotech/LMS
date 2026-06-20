/**
 * Feature 011 — the shared MeetingTemplate config schema (data-model.md §4).
 *
 * This is the SINGLE source the resolver, the four real port adapters, the API
 * DTOs, and the admin RHF form all consume (research R2/R3). The whole template
 * config is ONE validated JSON value (no migration churn when a vertical or a
 * field is added). Validation (FR-002/SC-009) rejects unknown enums, an
 * unrecognized required-step type, an out-of-range reminder offset, contradictory
 * postures, an unknown role in a pre-grant / playback audience, and a raw literal
 * where an i18n key is required (FR-022).
 *
 * The 5 `ResolvedTemplateConfig` fields (002) are the FIRST five fields below; the
 * resolver returns a STRUCTURAL SUPERSET (these 5 + the share/chat/recording/file
 * slices + the vertical) which 002 snapshots verbatim onto the meeting — so the
 * extra slices land in `Meeting.appliedTemplateConfig` with no 002 code change.
 */
import { z } from 'zod';

/** Admission policy the template prescribes — matches 003's WAITING_ROOM/OPEN/LOCKED. */
export const TEMPLATE_ADMISSION_POLICIES = [
  'WAITING_ROOM',
  'OPEN',
  'LOCKED',
] as const;
export type TemplateAdmissionPolicy = (typeof TEMPLATE_ADMISSION_POLICIES)[number];

/** Layout/session mode the template prescribes (the UI layout label, FR-003). */
export const TEMPLATE_LAYOUT_MODES = ['DEFAULT', 'SPEAKER', 'GRID'] as const;
export type TemplateLayoutMode = (typeof TEMPLATE_LAYOUT_MODES)[number];

/** Screen-share permission mode — matches 005's ScreenSharePermissionMode. */
export const TEMPLATE_SHARE_PERMISSION_MODES = [
  'HOST_ONLY',
  'EXPLICIT_GRANT',
  'ALL_PARTICIPANTS',
] as const;
export type TemplateSharePermissionMode =
  (typeof TEMPLATE_SHARE_PERMISSION_MODES)[number];

/** Chat announce mode — matches 006's ChatAnnounceMode. */
export const TEMPLATE_CHAT_ANNOUNCE_MODES = [
  'HOST_ONLY',
  'HOST_AND_ASSISTANT',
] as const;
export type TemplateChatAnnounceMode =
  (typeof TEMPLATE_CHAT_ANNOUNCE_MODES)[number];

/** The recognized required-step types (FR-014). Matches the Prisma RequiredStepType. */
export const TEMPLATE_REQUIRED_STEP_TYPES = [
  'INTAKE',
  'CONSENT',
  'IDENTITY_CHECK',
  'ATTENDANCE',
  'CERTIFICATE',
  // Feature 031 — tele-therapy crisis safety. LOCATION + EMERGENCY_CONTACT materialize on a
  // THERAPY-template meeting and are satisfied by the crisis-safety capture (the consent/
  // identity required-step precedent).
  'LOCATION',
  'EMERGENCY_CONTACT',
] as const;
export type TemplateRequiredStepType =
  (typeof TEMPLATE_REQUIRED_STEP_TYPES)[number];

/** The four shipped/designed-for verticals (FR-001/FR-004). Matches Prisma TemplateVertical. */
export const TEMPLATE_VERTICALS = [
  'LEGAL',
  'THERAPY',
  'EDUCATION',
  'FITNESS',
] as const;
export type TemplateVerticalValue = (typeof TEMPLATE_VERTICALS)[number];

/** File-permission default for documents exchanged in the session (010 honors it). */
export const TEMPLATE_FILE_PERMISSION_DEFAULTS = [
  'PRIVATE',
  'HOST_AND_ADMIN',
] as const;
export type TemplateFilePermissionDefault =
  (typeof TEMPLATE_FILE_PERMISSION_DEFAULTS)[number];

/** The roles a pre-grant / playback-audience entry may reference (FR-002 — unknown rejected). */
export const TEMPLATE_KNOWN_ROLES = [
  'OWNER',
  'ADMIN',
  'HOST',
  'ASSISTANT',
  'PARTICIPANT',
  'AUDITOR',
] as const;

/**
 * An i18n KEY (not a raw literal). The constraint encodes FR-022: canned/
 * compliance/consent-notice strings are KEYS resolved per locale, never literals.
 * Keys look like `templates.therapy.canned.welcome` — lowercase dot-segments.
 */
const i18nKey = z
  .string()
  .min(1)
  .regex(
    /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/,
    'must be an i18n key (dot-separated segments), not a raw literal',
  );

const messageScope = z.enum(['ROOM', 'ANNOUNCEMENT']);

/** A canned message / compliance prompt — label/body are i18n KEYS (FR-022). */
const templateMessageSchema = z.object({
  id: z.string().min(1),
  labelKey: i18nKey,
  bodyKey: i18nKey,
  scope: messageScope,
});
export type TemplateMessage = z.infer<typeof templateMessageSchema>;

const shareSliceSchema = z.object({
  permissionMode: z.enum(TEMPLATE_SHARE_PERMISSION_MODES),
  preGrants: z.array(z.string().min(1)).optional(),
});

const chatSliceSchema = z.object({
  announceMode: z.enum(TEMPLATE_CHAT_ANNOUNCE_MODES),
  cannedMessages: z.array(templateMessageSchema),
  compliancePrompts: z.array(templateMessageSchema),
});

const recordingSliceSchema = z.object({
  recordByDefault: z.boolean(),
  playbackAudience: z.array(z.string().min(1)),
  retentionDefaultDays: z.number().int().min(0).nullable(),
  consentNoticeKey: i18nKey,
});

/**
 * The base config shape (pre-strict, pre-superRefine). Reminder offsets are sorted +
 * deduped via a transform; required steps are deduped (recognized types only).
 */
const baseConfigShape = z.object({
  // — the 5 ResolvedTemplateConfig fields (002 reads these; matches the frozen interface) —
  admissionPolicy: z.enum(TEMPLATE_ADMISSION_POLICIES),
  recordingDefault: z.boolean(),
  layoutMode: z.enum(TEMPLATE_LAYOUT_MODES),
  reminderOffsetsMinutes: z
    .array(z.number().int().min(0))
    .nullable()
    .transform((value) =>
      value === null ? null : [...new Set(value)].sort((a, b) => a - b),
    ),
  requiredSteps: z
    .array(z.enum(TEMPLATE_REQUIRED_STEP_TYPES))
    .transform((value) => [...new Set(value)]),
  // — feature 005 share slice —
  share: shareSliceSchema,
  // — feature 006 chat slice —
  chat: chatSliceSchema,
  // — feature 008 recording slice —
  recording: recordingSliceSchema,
  // — feature 010 file default (config-only; honored by 010's default-deny model) —
  filePermissionDefault: z.enum(TEMPLATE_FILE_PERMISSION_DEFAULTS),
});

/**
 * The WRITE-time base object: `.strict()` so an unknown field on create/clone/edit is
 * rejected (the whitelist discipline — FR-002). The resolver's snapshot superset
 * (which adds `vertical`) is read back through {@link ResolvedSnapshotConfigSchema}
 * below, NOT this strict schema.
 */
const baseConfigSchema = baseConfigShape.strict();

/** Verticals that mandate consent-before-recording (a recordByDefault posture needs CONSENT). */
const CONSENT_MANDATING_VERTICALS = new Set<TemplateVerticalValue>([
  'THERAPY',
  'LEGAL',
]);

/** Verticals that mandate a waiting room (an OPEN admission posture is rejected). */
const WAITING_ROOM_MANDATING_VERTICALS = new Set<TemplateVerticalValue>([
  'THERAPY',
  'LEGAL',
]);

const knownRoles = new Set<string>(TEMPLATE_KNOWN_ROLES);

/**
 * Build the config schema. The `.superRefine` encodes the contradictory-posture
 * rules (FR-002) — they are vertical-aware, so the schema is a function of the
 * vertical. The default (no vertical) applies the role/structural rules only.
 */
export function buildMeetingTemplateConfigSchema(
  vertical?: TemplateVerticalValue,
) {
  return baseConfigSchema.superRefine((config, ctx) => {
    // (a) record-by-default ON but CONSENT not required, for a consent-mandating vertical → reject.
    if (
      config.recording.recordByDefault === true &&
      !config.requiredSteps.includes('CONSENT') &&
      vertical !== undefined &&
      CONSENT_MANDATING_VERTICALS.has(vertical)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['recording', 'recordByDefault'],
        message:
          'recordByDefault requires a CONSENT required step for this vertical (consent-before-recording)',
      });
    }
    // (b) OPEN admission for a waiting-room-mandating vertical → reject.
    if (
      config.admissionPolicy === 'OPEN' &&
      vertical !== undefined &&
      WAITING_ROOM_MANDATING_VERTICALS.has(vertical)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['admissionPolicy'],
        message: 'this vertical mandates a waiting room — OPEN admission is not allowed',
      });
    }
    // (c) an unknown role in a share pre-grant → reject.
    const preGrants = config.share.preGrants ?? [];
    preGrants.forEach((role, index) => {
      if (!knownRoles.has(role)) {
        ctx.addIssue({
          code: 'custom',
          path: ['share', 'preGrants', index],
          message: `unknown role in preGrants: ${role}`,
        });
      }
    });
    // (d) an unknown role in the playback audience → reject.
    config.recording.playbackAudience.forEach((role, index) => {
      if (!knownRoles.has(role)) {
        ctx.addIssue({
          code: 'custom',
          path: ['recording', 'playbackAudience', index],
          message: `unknown role in playbackAudience: ${role}`,
        });
      }
    });
  });
}

/**
 * The vertical-agnostic schema (the role/structural rules). The service validates
 * with the VERTICAL-AWARE schema (buildMeetingTemplateConfigSchema(vertical)) so
 * the contradictory-posture rules apply; this export covers the cases where the
 * vertical is not in scope (e.g. an adapter's defensive re-validation of a stored
 * snapshot, which was already validated on write).
 */
export const MeetingTemplateConfigSchema = buildMeetingTemplateConfigSchema();

/** The validated config value (the inferred output type — transforms applied). */
export type MeetingTemplateConfig = z.infer<typeof MeetingTemplateConfigSchema>;

/** The config as written (the INPUT type — before transforms; what a caller supplies). */
export type MeetingTemplateConfigInput = z.input<
  typeof MeetingTemplateConfigSchema
>;

/**
 * The resolver's return — a structural superset of the frozen 002
 * `ResolvedTemplateConfig` (its 5 fields) plus the slices + the vertical. 002
 * reads the 5 fields and spreads the whole object into `appliedTemplateConfig`
 * (research R2), so the slices + vertical land in the snapshot.
 */
export interface ResolvedTemplateConfig extends MeetingTemplateConfig {
  /** The template's vertical, carried into the snapshot for the recording adapter's per-vertical default. */
  vertical: TemplateVerticalValue;
}

/**
 * The SNAPSHOT-READ schema the three meeting-keyed adapters (005 share, 006 chat,
 * 008 recording) use to defensively re-validate `Meeting.appliedTemplateConfig`.
 *
 * The snapshot is the resolver's SUPERSET (the strict config + the extra `vertical`
 * field — and possibly future superset fields), so this read schema is
 * `.passthrough()` (NOT `.strict()`): the known config fields are validated so a
 * tampered/garbage snapshot still falls back to the safe default, while the legit
 * superset extras (`vertical`) are tolerated. WITHOUT this, the strict
 * `MeetingTemplateConfigSchema` would reject every from-template snapshot on the
 * extra `vertical` key and the adapters would always return the safe default — the
 * template's share/chat/recording slices would never apply.
 */
export const ResolvedSnapshotConfigSchema = baseConfigShape.passthrough();
export type ResolvedSnapshotConfig = z.infer<typeof ResolvedSnapshotConfigSchema>;
