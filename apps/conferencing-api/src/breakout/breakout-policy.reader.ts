import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import {
  CONSENT_INHERITANCE_PORT,
  type ConsentInheritancePort,
} from './consent-inheritance.port.js';
import type { InheritedPolicyDto, SharePermissionModeDto } from './dto/breakout.dto.js';
import {
  RECORDING_INHERITANCE_PORT,
  type RecordingInheritancePort,
} from './recording-inheritance.port.js';

/**
 * T026 — the inherited-policy read-through (FR-019/FR-020). Reads the recording
 * posture (008 seam, safe default `recordingActive:false`), the consent requirement
 * (012 seam, safe default `consentRequired:false`), and the parent 005
 * `ScreenShareState.permissionMode` directly via the raw PrismaClient (org-claim
 * scoped at the call site; safe default 'HOST_ONLY' when no share state) —
 * NO per-breakout policy column, never a control that weakens the parent (the read
 * is the only surface; full inheritance attaches when 008/012 land).
 */
@Injectable()
export class BreakoutPolicyReader {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(RECORDING_INHERITANCE_PORT)
    private readonly recording: RecordingInheritancePort,
    @Inject(CONSENT_INHERITANCE_PORT)
    private readonly consent: ConsentInheritancePort,
  ) {}

  /** Resolve the inherited recording/consent/sharing posture for a parent room. */
  async readInheritedPolicy(input: {
    meetingId: string;
    organizationId: string;
    mediaSessionId: string;
  }): Promise<InheritedPolicyDto> {
    const [recording, consent, shareMode] = await Promise.all([
      this.recording.recordingStateFor(input.meetingId),
      this.consent.consentStateFor(input.meetingId),
      this.readShareMode(input.organizationId, input.mediaSessionId),
    ]);
    return {
      recordingActive: recording.recordingActive,
      consentRequired: consent.consentRequired,
      sharePermissionMode: shareMode,
    };
  }

  /** The parent 005 share posture (read-only; safe default HOST_ONLY when absent). */
  private async readShareMode(
    organizationId: string,
    mediaSessionId: string,
  ): Promise<SharePermissionModeDto> {
    const state = await this.prisma.screenShareState.findFirst({
      where: { organizationId, mediaSessionId },
      select: { permissionMode: true },
    });
    return state?.permissionMode ?? 'HOST_ONLY';
  }
}
