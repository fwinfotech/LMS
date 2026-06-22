import { Injectable } from '@nestjs/common';

/**
 * Feature 033 — the live-ASR / transcription seam (the 008 MediaServerPort precedent). The
 * REAL adapter (streaming captions into the realtime gateway, behind TRANSCRIPTION_ENABLED) is
 * a flagged follow-up; the {@link MockTranscriptionAdapter} is the dev/test default — it
 * produces a DETERMINISTIC transcript from the session identity (no live SFU/ASR), so the
 * control-plane (consent gate → encrypt-at-rest → retention) is fully exercisable now.
 *
 * The port returns the PLAINTEXT transcript bytes; the service computes the sha256 contentHash
 * over them and stores them ENCRYPTED via the OBJECT_STORAGE_PORT under a DISTINCT key
 * namespace. The transcript text NEVER touches an audit payload (FR-008).
 */

export interface TranscribeInput {
  /** The transcription session id (deterministic-seed for the mock). */
  readonly transcriptionSessionId: string;
  /** The 004 media session being transcribed. */
  readonly mediaSessionId: string;
  readonly meetingId: string;
}

export interface TranscribeResult {
  /** The PLAINTEXT transcript bytes (the service encrypts at rest + hashes). */
  readonly transcript: Uint8Array;
  /** A backend label for explainability (mock | livekit | …). */
  readonly backend: string;
}

export interface TranscriptionPort {
  /** Produce the finalized transcript for a (consented) session. */
  finalizeTranscript(input: TranscribeInput): Promise<TranscribeResult>;
}

export const TRANSCRIPTION_PORT = Symbol('TRANSCRIPTION_PORT');

/**
 * The deterministic mock ASR (dev/test default). The transcript is a stable function of the
 * session ids — the SAME session always yields byte-identical plaintext (so encrypt→decrypt
 * round-trips assert equality and the contentHash is reproducible). No live SFU/ASR.
 */
@Injectable()
export class MockTranscriptionAdapter implements TranscriptionPort {
  async finalizeTranscript(input: TranscribeInput): Promise<TranscribeResult> {
    const lines = [
      `# Transcript (mock ASR)`,
      `meeting=${input.meetingId}`,
      `session=${input.mediaSessionId}`,
      `transcription=${input.transcriptionSessionId}`,
      `[00:00] Host: Thank you all for joining today.`,
      `[00:05] Participant: Glad to be here.`,
      `[00:12] Host: Let us begin.`,
    ];
    const transcript = new TextEncoder().encode(lines.join('\n'));
    return { transcript, backend: 'mock' };
  }
}
