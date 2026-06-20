import { z } from 'zod';

/**
 * Zod schemas for EVERY untrusted external payload at the 052 boundary (Art. XVIII): the uploaded
 * manifest, the SCORM runtime commit, the xAPI statement, and the LTI AGS score. Validation runs before
 * the application layer; a malformed payload is rejected fail-closed and nothing is written.
 */

const SUSPEND_DATA_MAX = 64 * 1024; // 64 KiB cap on opaque resume blob

/** SCORM runtime commit (PUT …/runtime). Both 1.2 and 2004 elements; all optional, bounded. */
export const ScormCommitSchema = z
  .object({
    completionStatus: z.enum(['incomplete', 'completed', 'unknown']).optional(),
    successStatus: z.enum(['passed', 'failed', 'unknown']).optional(),
    lessonStatus: z.string().max(32).optional(),
    scoreScaled: z.number().min(-1).max(1).optional(),
    scoreRaw: z.number().finite().optional(),
    scoreMax: z.number().finite().positive().optional(),
    location: z.string().max(4096).optional(),
    suspendData: z.string().max(SUSPEND_DATA_MAX).optional(),
  })
  .strict();
export type ScormCommitPayload = z.infer<typeof ScormCommitSchema>;

/** A single xAPI statement (POST /v1/xapi/statements). Minimal validated shape. */
export const XapiStatementSchema = z
  .object({
    id: z.string().uuid().optional(),
    actor: z
      .object({
        mbox: z.string().max(254).optional(),
        name: z.string().max(254).optional(),
        account: z
          .object({ name: z.string().max(254) })
          .partial()
          .optional(),
      })
      .passthrough(),
    verb: z.object({ id: z.string().url().max(2048) }).passthrough(),
    object: z.unknown(),
    result: z
      .object({
        success: z.boolean().optional(),
        completion: z.boolean().optional(),
        score: z
          .object({
            scaled: z.number().min(-1).max(1).optional(),
            raw: z.number().finite().optional(),
            max: z.number().finite().optional(),
          })
          .partial()
          .optional(),
      })
      .partial()
      .optional(),
  })
  .passthrough();
export type XapiStatementPayload = z.infer<typeof XapiStatementSchema>;

/** LTI AGS score (POST …/scores). Per the AGS Score Publish service. */
export const AgsScoreSchema = z
  .object({
    userId: z.string().min(1).max(255),
    scoreGiven: z.number().finite().nonnegative(),
    scoreMaximum: z.number().finite().positive(),
    activityProgress: z.string().max(32).optional(),
    gradingProgress: z.string().max(32).optional(),
    timestamp: z.string().max(64).optional(),
  })
  .strict();
export type AgsScorePayload = z.infer<typeof AgsScoreSchema>;

/** OIDC login-initiation params for an LTI launch (GET|POST /v1/lti/login). */
export const LtiLoginSchema = z
  .object({
    placementId: z.string().uuid(),
    iss: z.string().max(2048).optional(),
    login_hint: z.string().max(2048).optional(),
    target_link_uri: z.string().url().max(2048).optional(),
  })
  .passthrough();
export type LtiLoginPayload = z.infer<typeof LtiLoginSchema>;

/** Authenticated-launch completion (POST /v1/lti/launch). The `state` round-trips the ToolLaunch. */
export const LtiLaunchSchema = z
  .object({
    state: z.string().min(1).max(512),
    nonce: z.string().min(1).max(512),
  })
  .strict();
export type LtiLaunchPayload = z.infer<typeof LtiLaunchSchema>;

/** A raw uploaded manifest envelope (parsed structurally; XML parse + Zod in the adapter). */
export const ManifestEnvelopeSchema = z
  .object({
    filename: z.string().min(1).max(256),
    content: z
      .string()
      .min(1)
      .max(2 * 1024 * 1024),
  })
  .strict();
export type ManifestEnvelopePayload = z.infer<typeof ManifestEnvelopeSchema>;
