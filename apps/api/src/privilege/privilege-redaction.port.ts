import { Injectable } from '@nestjs/common';

/** The result of attempting to redact a privileged span from the egress output. */
export interface PrivilegeRedactionResult {
  /** True = the excluded byte span was removed from the egress output. */
  applied: boolean;
  /** A short PII-free reason code when applied=false (never content). */
  reason?: string;
}

export interface PrivilegeRedactionInput {
  organizationId: string;
  mediaSessionId: string;
  intervalId: string;
  recordingId: string | null;
  /** The privileged span boundaries (PII-free timing only). */
  startedAt: Date;
  endedAt: Date | null;
  correlationId: string;
}

/**
 * Feature 030 — the byte-level egress redaction seam (FR-004). The ACTUAL removal of
 * the privileged bytes from the recording egress output is MEDIA-DEPENDENT (it needs a
 * live SFU egress cut) and is a flagged follow-up — so it sits behind THIS port with a
 * deterministic {@link MockPrivilegeRedactionAdapter} bound in dev/tests (NO live media
 * effect). The CONTROL-PLANE invariant does NOT depend on this port: the served
 * RecordingManifest EXCLUDES the privileged span REGARDLESS of the redaction outcome
 * (US2 holds today — what bytes are served is decided by the manifest, not by this
 * port). This port only records whether the deferred byte-cut SUCCEEDED so the custody
 * trail is honest (REDACTION_APPLIED / REDACTION_FAILED — never a silent success).
 */
export interface PrivilegeRedactionPort {
  redactSpan(input: PrivilegeRedactionInput): Promise<PrivilegeRedactionResult>;
}

export const PRIVILEGE_REDACTION_PORT = Symbol('PRIVILEGE_REDACTION_PORT');

/**
 * The deterministic, NETWORK-FREE default (the standing no-live-effect decision). It
 * never touches media bytes — it reports `applied: true` so the custody trail records a
 * deterministic REDACTION_APPLIED. A live LiveKit-egress-cut adapter rebinds this port
 * with NO interface change (the documented follow-up F1); when the live adapter cannot
 * cut a span it returns `applied: false` + a reason and the service records
 * REDACTION_FAILED (never a silent success). The manifest exclusion is unaffected
 * either way.
 */
@Injectable()
export class MockPrivilegeRedactionAdapter implements PrivilegeRedactionPort {
  async redactSpan(input: PrivilegeRedactionInput): Promise<PrivilegeRedactionResult> {
    void input;
    return { applied: true };
  }
}
