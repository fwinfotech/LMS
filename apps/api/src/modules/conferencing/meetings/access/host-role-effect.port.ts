import { Injectable } from '@nestjs/common';

/**
 * Feature 028 (T06) — the HOST-ROLE-EFFECT seam (US4, plan "Live SFU re-grant
 * propagation is DEFERRED behind HostRoleEffectPort/MediaServerPort (mock now)").
 * Promoting a co-host / transferring primary host flips the AUTHORITATIVE role in the
 * MeetingHostGrant ledger TONIGHT; the promoted identity gains HOST on their NEXT
 * credential mint (the control plane is authoritative). The LIVE in-session re-grant
 * of an ALREADY-connected SFU session (so a promoted co-host's publish authority
 * changes mid-call without a re-mint) is the DEFERRED media effect — the 004/005
 * control-plane-now / media-effect-later precedent.
 *
 * The DEFAULT {@link NoopHostRoleEffectAdapter} is a NON-CONNECTING no-op: it records
 * the intent and returns; it NEVER opens an SFU connection. A live LocalLiveKitAdapter
 * (which would call the SFU's update-participant API) is a flagged follow-up that
 * swaps this adapter WITHOUT changing the interface.
 */
export interface HostRoleEffectInput {
  readonly organizationId: string;
  readonly meetingId: string;
  readonly occurrenceId: string | null;
  /** The grantee's resolvedIdentityKey whose live media role should become HOST. */
  readonly resolvedIdentityKey: string;
  /** PRIMARY_TRANSFER demotes the prior host; carry their identity for the (deferred) downgrade. */
  readonly demotedResolvedIdentityKey: string | null;
}

export interface HostRoleEffectPort {
  /**
   * Apply the live host-role change to an already-connected session. The default is a
   * no-op (the authoritative flip already happened in the grant ledger; the credential
   * reflects it on next mint).
   */
  applyHostRole(input: HostRoleEffectInput): Promise<void>;
}

export const HOST_ROLE_EFFECT_PORT = Symbol('HOST_ROLE_EFFECT_PORT');

/** The documented safe default: record-the-intent no-op; NEVER connects to a live SFU. */
@Injectable()
export class NoopHostRoleEffectAdapter implements HostRoleEffectPort {
  async applyHostRole(): Promise<void> {
    // Deferred live SFU re-grant (flagged follow-up). The grant ledger is the
    // authoritative source; the next credential mint applies the new role.
  }
}
