/**
 * 043 — OrgRecordingPolicy value object + the policy gate (INV-7).
 *
 *   off       — no session in the org may record; per-session `recordingEnabled` must be false.
 *   optional  — an instructor MAY enable recording per session (still consent-gated at access — INV-6).
 *
 * Default `off` (recording is off by default at the org level). The org policy can NEVER force a
 * recording on; turning recording on is always a per-session instructor choice within `optional`.
 */
export const RECORDING_POLICIES = ['off', 'optional'] as const;
export type OrgRecordingPolicy = (typeof RECORDING_POLICIES)[number];

export const isRecordingPolicy = (value: string): value is OrgRecordingPolicy =>
  (RECORDING_POLICIES as readonly string[]).includes(value);

/**
 * Whether a per-session `recordingEnabled=true` is permitted under the org policy (INV-7). With policy
 * `off` recording is never permitted; with `optional` an instructor may opt in. A request to enable
 * recording under `off` is refused at schedule time (`RecordingNotPermittedError`).
 */
export const recordingOptInAllowed = (
  policy: OrgRecordingPolicy,
  recordingEnabled: boolean,
): boolean => {
  if (!recordingEnabled) return true; // never recording is always allowed
  return policy === 'optional';
};
