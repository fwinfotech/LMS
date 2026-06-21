import { Injectable } from '@nestjs/common';
import type { ChatAnnounceMode } from '@repo/conferencing-db';

/**
 * T017 — the per-vertical chat-config seam (FR-007/FR-015, C8; owned by 011/012).
 * The default of *who may announce*, plus the niche-aware **canned-message** set
 * and **compliance-prompt** set, are carried per vertical from the meeting's
 * template (011) / consent notice text (012). The default
 * {@link DefaultChatPolicyAdapter} returns the safe HOST_ONLY announce default with
 * EMPTY canned/compliance sets (mirroring 005's HostOnlySharePolicyAdapter /
 * 002's UnlimitedPlanLimitsAdapter). The two host-governed private toggles default
 * OFF at the ChatPolicy column level (not via this seam). Replaced by feature 011's
 * `TemplateBackedChatPolicyAdapter` (the binding is repointed in ChatModule without
 * changing this interface; 012 still owns consent acceptance); retained as the
 * documented safe default for the no-template path. A host's explicit policy change
 * always overrides the default and is recorded.
 *
 * Consent acceptance is NOT captured here — chat surfaces and records the prompt;
 * 012 owns acceptance/versioning/gating (FR-015/C8).
 */

/** A one-click canned message the template seam supplies (FR-015). */
export interface CannedMessage {
  readonly id: string;
  readonly label: string;
  readonly body: string;
  readonly scope: 'ROOM' | 'ANNOUNCEMENT';
}

/** A preloaded compliance prompt (e.g. "Please confirm consent to proceed", FR-015). */
export interface CompliancePrompt {
  readonly id: string;
  readonly label: string;
  readonly body: string;
  readonly scope: 'ROOM' | 'ANNOUNCEMENT';
}

export interface TemplateChatPolicy {
  readonly announceMode: ChatAnnounceMode;
  readonly cannedMessages: readonly CannedMessage[];
  readonly compliancePrompts: readonly CompliancePrompt[];
}

export interface TemplateChatPolicyPort {
  defaultPolicyFor(meetingId: string): Promise<TemplateChatPolicy>;
}

export const TEMPLATE_CHAT_POLICY_PORT = Symbol('TEMPLATE_CHAT_POLICY_PORT');

/** Safe default: host-only announce, no canned/compliance content (default-deny baseline). */
@Injectable()
export class DefaultChatPolicyAdapter implements TemplateChatPolicyPort {
  async defaultPolicyFor(meetingId: string): Promise<TemplateChatPolicy> {
    void meetingId;
    return {
      announceMode: 'HOST_ONLY',
      cannedMessages: [],
      compliancePrompts: [],
    };
  }
}
