import { Injectable } from '@nestjs/common';
import type { ScreenSharePermissionMode } from '@repo/conferencing-db';

/**
 * T016 — the per-vertical default share-permission seam (FR-009, C2; owned by
 * feature 011). The default of *who may share* (e.g. education instructor-only)
 * and niche labels/prompts are carried per vertical from the meeting's template.
 * The default {@link HostOnlySharePolicyAdapter} returns the safe HOST_ONLY
 * default with no per-participant pre-grants (mirroring 002's
 * UnlimitedPlanLimitsAdapter / 003's UnlimitedRoomCapacityAdapter / 004's
 * UnlimitedMediaCapacityAdapter shape). Replaced by feature 011's
 * `TemplateBackedSharePolicyAdapter` (the binding is repointed in MediaModule
 * without changing this interface); retained as the documented safe default for the
 * no-template path. A host's later explicit change always overrides the default and
 * is recorded (005 owns that path — unchanged).
 */

export interface TemplateSharePolicy {
  readonly permissionMode: ScreenSharePermissionMode;
  /** Resolved identity keys to pre-grant on first share-relevant action (optional). */
  readonly preGrants?: readonly string[];
}

export interface TemplateSharePolicyPort {
  defaultPolicyFor(meetingId: string): Promise<TemplateSharePolicy>;
}

export const TEMPLATE_SHARE_POLICY_PORT = Symbol('TEMPLATE_SHARE_POLICY_PORT');

/** Safe default: host-only, no pre-grants (default-deny baseline). */
@Injectable()
export class HostOnlySharePolicyAdapter implements TemplateSharePolicyPort {
  async defaultPolicyFor(meetingId: string): Promise<TemplateSharePolicy> {
    void meetingId;
    return { permissionMode: 'HOST_ONLY' };
  }
}
