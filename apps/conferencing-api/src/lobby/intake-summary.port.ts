import { Injectable } from '@nestjs/common';

/**
 * T018 — read-only intake-summary seam (R10/C2 — feature 010/011 owns intake
 * content). The host pre-admit panel shows the claimed name + reason + invite
 * status + timestamps regardless; the intake summary is an optional enrichment.
 * The default adapter returns `null` ("no summary available") so the panel
 * still renders (FR-027/SC-012). Feature 010/011 replaces the binding WITHOUT
 * changing this interface.
 */
export interface IntakeSummary {
  /** Short host-facing summary text (never the raw intake form). */
  readonly text: string;
  /** When the underlying intake was captured. */
  readonly capturedAt: string;
}

export interface IntakeSummaryQuery {
  readonly organizationId: string;
  readonly meetingId: string;
  readonly arrivalIdentityKey: string;
}

export interface IntakeSummaryPort {
  summaryFor(query: IntakeSummaryQuery): Promise<IntakeSummary | null>;
}

export const INTAKE_SUMMARY_PORT = Symbol('INTAKE_SUMMARY_PORT');

/** Default binding: no intake store yet (feature 010/011 not built). */
@Injectable()
export class NullIntakeSummaryAdapter implements IntakeSummaryPort {
  async summaryFor(): Promise<IntakeSummary | null> {
    return null;
  }
}
