import { Injectable } from '@nestjs/common';

/**
 * T020 — per-invitee recognition seam (R4/C1 — feature 002 owns the
 * per-invitee directory). Resolves whether a resolved identity is a recognized
 * invitee for the meeting. The default adapter returns `false` for guests so
 * they resolve to `UNKNOWN`; org members are resolved to `INVITED` by role at
 * the service layer. INDETERMINATE always maps to `UNKNOWN` (FR-018a). Feature
 * 002 replaces the binding WITHOUT changing this interface.
 */
export interface InviteRecognitionQuery {
  readonly organizationId: string;
  readonly meetingId: string;
  readonly resolvedIdentityKey: string;
}

export interface InviteDirectoryPort {
  isRecognizedInvitee(query: InviteRecognitionQuery): Promise<boolean>;
}

export const INVITE_DIRECTORY_PORT = Symbol('INVITE_DIRECTORY_PORT');

/** Default binding: guests are not recognized invitees → UNKNOWN (FR-018a). */
@Injectable()
export class DefaultInviteDirectoryAdapter implements InviteDirectoryPort {
  async isRecognizedInvitee(): Promise<boolean> {
    return false;
  }
}
