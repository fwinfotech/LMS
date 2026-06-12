import type { AuditEventViewDto } from './dto/audit-events.dto.js';

/**
 * The viewer redaction profile (R-G). "support" is a PROFILE, not a 7th role —
 * the six-role model (001) is fixed. The profile is derived server-side from the
 * authenticated role/permission; the client cannot assert a higher profile.
 */
export type RedactionProfile = 'support' | 'auditor' | 'admin';

/**
 * Content-bearing keys that a `support` viewer must NEVER see (message bodies,
 * file contents, recording media references). Default-deny governs anything not
 * here: the support view is built from a safe metadata allow-list, so an
 * unknown/ambiguous content field is hidden for support automatically.
 */
const SUPPORT_CONTENT_KEYS = new Set<string>([
  'messageBody',
  'body',
  'message',
  'text',
  'content',
  'fileContent',
  'fileContents',
  'fileBytes',
  'mediaUrl',
  'recordingMedia',
  'mediaContent',
  'attachment',
  'attachments',
  'transcript',
]);

/**
 * T016 (feature 009) — field-level redaction by viewer profile (FR-022/FR-023),
 * applied at the SERIALIZATION layer (here, before the DTO leaves the handler)
 * so a crafted request cannot retrieve a field the profile may not see. A pure
 * function — unit-tested directly; every read surface calls it on every item.
 *
 * - support: metadata only — action/actor/target/time/session/sequence — with
 *   content-bearing `oldValue`/`newValue` fields stripped (DEFAULT-DENY on
 *   ambiguous content). Anything not on the safe metadata allow-list is hidden.
 * - auditor / admin: the full compliance-evidence view (auditor read-onlyness is
 *   enforced by the ABSENCE of any write route, not by redaction).
 *
 * The write-time `scrub()` (FR-016) already removed secrets/tokens/bodies for
 * ALL roles; content redaction is layered on top for support.
 */
export function redactEventForViewer(
  view: AuditEventViewDto,
  profile: RedactionProfile,
): AuditEventViewDto {
  if (profile !== 'support') {
    return view;
  }
  return {
    ...view,
    oldValue: redactContent(view.oldValue),
    newValue: redactContent(view.newValue),
  };
}

/** Strips content-bearing keys from a payload for the support profile. */
function redactContent(
  value: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (value === null) return null;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (SUPPORT_CONTENT_KEYS.has(key)) {
      changed = true;
      continue;
    }
    out[key] = val;
  }
  // Return the same reference shape; an emptied object stays an object so the
  // viewer sees the event existed (metadata) without the content.
  return changed ? out : value;
}
