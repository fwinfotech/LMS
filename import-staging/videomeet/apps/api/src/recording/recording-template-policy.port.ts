import { Injectable } from '@nestjs/common';

/**
 * T022 — the niche-defaults seam (FR-027/SC-015; owned by 011). The per-vertical
 * record-by-default setting, default playback audience, retention default, and
 * recording-consent notice content are supplied by the meeting's template. The
 * default {@link DefaultRecordingTemplatePolicyAdapter} returns the safe defaults
 * (record OFF unless the template says so — even then the indicator + consent flow
 * still surface; audience = host + admins; per-vertical retention default applies;
 * a generic consent-notice key). The underlying recording/consent/access/retention
 * model is identical across verticals (relabel = i18n only). Replaced by feature
 * 011's `TemplateBackedRecordingPolicyAdapter` (the binding is repointed in
 * RecordingModule WITHOUT reshaping the model or changing this interface); retained
 * as the documented safe default for the no-template path. Mirrors 005's
 * HostOnlySharePolicyAdapter / 006's DefaultChatPolicyAdapter shape.
 */

export interface RecordingTemplatePolicy {
  /** Whether a session records by default for this vertical (FR-027). */
  readonly recordByDefault: boolean;
  /** The default playback audience (roles permitted to view/download). */
  readonly playbackAudience: readonly string[];
  /** The retention default in days; null ⇒ the retention port's per-vertical default applies. */
  readonly retentionDefaultDays: number | null;
  /** The niche-aware consent-notice i18n key surfaced before/at start. */
  readonly consentNoticeKey: string;
  /** The vertical/template key (for the per-vertical retention default), if known. */
  readonly vertical: string | null;
}

export interface RecordingTemplatePolicyPort {
  policyFor(meetingId: string): Promise<RecordingTemplatePolicy>;
}

export const RECORDING_TEMPLATE_POLICY_PORT = Symbol(
  'RECORDING_TEMPLATE_POLICY_PORT',
);

/** Safe default: record OFF, audience = host + admins, generic consent notice. */
@Injectable()
export class DefaultRecordingTemplatePolicyAdapter
  implements RecordingTemplatePolicyPort
{
  async policyFor(meetingId: string): Promise<RecordingTemplatePolicy> {
    void meetingId;
    return {
      recordByDefault: false,
      playbackAudience: ['HOST', 'ADMIN'],
      retentionDefaultDays: null,
      consentNoticeKey: 'session.recording.consent.generic',
      vertical: null,
    };
  }
}
