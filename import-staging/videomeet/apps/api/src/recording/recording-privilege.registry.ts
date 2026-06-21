import { Injectable, Logger } from '@nestjs/common';

/**
 * A privileged time span [startedAt, endedAt) on a recording's captured timeline.
 * `endedAt === null` means the interval is still OPEN at read time — the deriver
 * MUST treat it as extending to the recording's captured end (FAIL-CLOSED, FR-003):
 * an unknown/open boundary excludes everything from its start to the recording end so
 * no privileged content ever leaks.
 */
export interface PrivilegeSpan {
  startedAt: Date;
  /** null = OPEN → excluded to the recording end (fail-closed, FR-003). */
  endedAt: Date | null;
}

/** The recording's captured span the manifest is derived against. */
export interface CapturedSpan {
  startedAt: Date;
  /** null while still capturing (no finalized stop) — treated as "now" by the deriver. */
  stoppedAt: Date | null;
}

/** One served manifest segment — a contiguous DISCOVERABLE (non-privileged) span. */
export interface ManifestSegment {
  startedAt: Date;
  endedAt: Date;
}

/** The served recording manifest: the captured span MINUS every privileged span. */
export interface RecordingManifest {
  recordingId: string;
  capturedStartedAt: Date;
  capturedEndedAt: Date;
  /** The DISCOVERABLE segments (privileged spans subtracted) — what bytes are served. */
  segments: ManifestSegment[];
  /** True when at least one privileged span overlapped the captured span (US2). */
  hasPrivilegedExclusion: boolean;
}

/**
 * The privilege-manifest deriver a module registers into the registry. Given a
 * recording (its id + captured span), it returns the privileged spans to SUBTRACT
 * from the served manifest. The registry's default deriver (registered by
 * RecordingModule) returns NO spans → the FULL captured span is served — a safe,
 * NON-WEAKENING default when PrivilegeModule is absent (the manifest is never made
 * MORE permissive than reality by the absence of the privilege feature).
 */
export interface PrivilegeManifestDeriver {
  /**
   * Return the privileged spans overlapping the recording's captured span (the
   * deriver resolves them by recordingId / mediaSessionId, org-scoped). An OPEN
   * span (endedAt null) MUST be returned as null so the consumer excludes it
   * fail-closed to the recording end.
   */
  privilegedSpansFor(input: {
    organizationId: string;
    recordingId: string;
    mediaSessionId: string;
    captured: CapturedSpan;
  }): Promise<PrivilegeSpan[]>;
}

/**
 * Feature 030 — the privilege registry RecordingModule provides + exports (the 020
 * erasure-registry / 028 host-role-broker precedent). It breaks the dependency cycle:
 * RecordingModule's serve path consults THIS registry interface, NEVER the
 * PrivilegeModule type (acyclic — RecordingModule never imports PrivilegeModule).
 * PrivilegeModule imports RecordingModule and self-registers its real deriver at
 * onModuleInit.
 *
 * The DEFAULT deriver yields NO privileged spans → the recording's FULL captured span
 * is served (no exclusion). That is the SAFE, NON-WEAKENING default: when the
 * privilege feature is absent there is nothing privileged to exclude, so serving the
 * full span is correct (the absence of the feature never relaxes a real exclusion).
 * When PrivilegeModule registers the real deriver, the manifest excludes the
 * privileged spans (US2 invariant).
 */
@Injectable()
export class RecordingPrivilegeRegistry {
  private readonly logger = new Logger(RecordingPrivilegeRegistry.name);

  /** Safe default: no privileged spans → the full captured span is served (non-weakening). */
  private deriver: PrivilegeManifestDeriver = {
    async privilegedSpansFor(): Promise<PrivilegeSpan[]> {
      return [];
    },
  };

  /** PrivilegeModule self-registers the real deriver at onModuleInit (idempotent: last wins). */
  register(deriver: PrivilegeManifestDeriver): void {
    this.deriver = deriver;
    this.logger.log('registered privilege-manifest deriver');
  }

  /** The currently-registered deriver (the safe default until PrivilegeModule registers). */
  current(): PrivilegeManifestDeriver {
    return this.deriver;
  }
}

export const RECORDING_PRIVILEGE_PORT = Symbol('RECORDING_PRIVILEGE_PORT');
