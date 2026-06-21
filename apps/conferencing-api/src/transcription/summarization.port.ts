import { Injectable } from '@nestjs/common';

/**
 * Feature 033 — the AI-summarization seam (the TranscriptionPort precedent). The REAL adapter
 * (a live Claude summarization behind TRANSCRIPTION_ENABLED) is a flagged follow-up; the
 * {@link MockSummarizationAdapter} is the dev/test default — it produces a DETERMINISTIC
 * GENERIC or SOAP-note draft from the transcript bytes (no live LLM), so the control-plane
 * (consent re-check → encrypt-at-rest → retention) is fully exercisable now.
 *
 * The port returns the PLAINTEXT summary bytes; the service computes the sha256 contentHash
 * over them and stores them ENCRYPTED via the OBJECT_STORAGE_PORT under a DISTINCT key
 * namespace. The summary text NEVER touches an audit payload (FR-008).
 */

export type SummaryKind = 'GENERIC' | 'SOAP_NOTE';

export interface SummarizeInput {
  readonly transcriptionSessionId: string;
  readonly meetingId: string;
  readonly summaryType: SummaryKind;
  /** The PLAINTEXT transcript bytes the summary derives from. */
  readonly transcript: Uint8Array;
}

export interface SummarizeResult {
  /** The PLAINTEXT summary bytes (the service encrypts at rest + hashes). */
  readonly summary: Uint8Array;
  readonly backend: string;
}

export interface SummarizationPort {
  /** Produce the finalized summary / SOAP-note draft from a (consented) transcript. */
  summarize(input: SummarizeInput): Promise<SummarizeResult>;
}

export const SUMMARIZATION_PORT = Symbol('SUMMARIZATION_PORT');

/**
 * The deterministic mock LLM (dev/test default). The summary is a stable function of the
 * inputs — a SOAP-note draft for THERAPY, a GENERIC draft otherwise — so encrypt→decrypt
 * round-trips assert equality and the contentHash is reproducible. No live LLM.
 */
@Injectable()
export class MockSummarizationAdapter implements SummarizationPort {
  async summarize(input: SummarizeInput): Promise<SummarizeResult> {
    const transcriptLen = input.transcript.byteLength;
    const lines =
      input.summaryType === 'SOAP_NOTE'
        ? [
            `# SOAP Note (mock draft)`,
            `meeting=${input.meetingId}`,
            `Subjective: Client reported engagement with the session.`,
            `Objective: Affect appropriate; participation noted.`,
            `Assessment: Stable; continue plan.`,
            `Plan: Schedule follow-up.`,
            `(derived from ${transcriptLen} transcript bytes)`,
          ]
        : [
            `# Summary (mock draft)`,
            `meeting=${input.meetingId}`,
            `Key points: introductions, agenda set, action items captured.`,
            `(derived from ${transcriptLen} transcript bytes)`,
          ];
    const summary = new TextEncoder().encode(lines.join('\n'));
    return { summary, backend: 'mock' };
  }
}
