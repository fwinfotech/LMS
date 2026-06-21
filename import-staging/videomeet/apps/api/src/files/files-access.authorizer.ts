import { Injectable } from '@nestjs/common';

/**
 * T018 — the SHARED FilesAccessAuthorizer: the single source of truth for the
 * default-deny access decision (data-model.md "Access-decision rule", R-B). The
 * serve path, the list, the grant-bounded URL issuance, AND the chat-link adapter
 * all consult it so there is ONE rule, never a duplicated check. It is pure — it
 * takes already-loaded rows and returns a decision; the callers do the loading +
 * the audit. The malware gate (version scanStatus / file lifecycleState) is checked
 * BEFORE the grant, so a grant can NEVER beat a pending/failed scan (FR-006..FR-008).
 */

export type FileDenyReason =
  | 'not_permitted'
  | 'scan_pending'
  | 'quarantined'
  | 'expired'
  | 'cross_tenant'
  | null;

export interface FileAccessDecision {
  readonly allow: boolean;
  readonly denyReason: FileDenyReason;
}

/** The subject of an access decision — an account or a guest, plus its meeting roles. */
export interface FileAccessSubject {
  readonly organizationId: string;
  readonly accountId: string | null;
  readonly guestIdentityId: string | null;
  /**
   * The roles the subject ACTIVELY holds on the file's meeting (resolved at access
   * time, so a departed member's grant / a lapsed role stops conferring — FR-030).
   * A host is 'HOST'; a member is their org role; a participant is 'PARTICIPANT'.
   */
  readonly meetingRoles: readonly string[];
}

const CAP_RANK: Record<string, number> = { VIEW: 1, DOWNLOAD: 2 };

function capabilitySatisfies(granted: string, requested: string): boolean {
  return (CAP_RANK[granted] ?? 0) >= (CAP_RANK[requested] ?? 99);
}

@Injectable()
export class FilesAccessAuthorizer {
  /**
   * Decide whether `subject` may access `file` at `capability`, against the
   * already-loaded `version` (the requested or current version) + the file's
   * non-revoked `grants`. ALLOW iff: file ACTIVE AND version scan-PASSED AND not
   * past expiresAt/retentionDueAt AND same org AND a non-revoked grant ≥ capability
   * that is either a USER grant for the subject OR a ROLE grant whose role the
   * subject ACTIVELY holds. Anything ambiguous ⇒ deny + the specific denyReason.
   */
  authorize(input: {
    file: {
      organizationId: string;
      lifecycleState: string;
      expiresAt: Date | null;
      retentionDueAt: Date | null;
    };
    version: { scanStatus: string };
    subject: FileAccessSubject;
    capability: 'VIEW' | 'DOWNLOAD';
    grants: readonly {
      subjectType: string;
      subjectRole: string | null;
      subjectAccountId: string | null;
      subjectGuestId: string | null;
      capability: string;
      revokedAt: Date | null;
    }[];
    now?: Date;
  }): FileAccessDecision {
    const now = input.now ?? new Date();

    // Tenant isolation FIRST — a cross-org subject can never reach the file.
    if (input.subject.organizationId !== input.file.organizationId) {
      return { allow: false, denyReason: 'cross_tenant' };
    }

    // The malware/lifecycle gate BEFORE the grant (the gate beats the grant).
    if (input.file.lifecycleState === 'QUARANTINED') {
      return { allow: false, denyReason: 'quarantined' };
    }
    if (input.file.lifecycleState === 'EXPIRED_DELETED') {
      return { allow: false, denyReason: 'expired' };
    }
    if (input.file.lifecycleState !== 'ACTIVE') {
      // PENDING_UPLOAD — not yet openable; the version is not scan-resolved.
      return { allow: false, denyReason: 'scan_pending' };
    }
    if (input.version.scanStatus === 'FAILED') {
      return { allow: false, denyReason: 'quarantined' };
    }
    if (input.version.scanStatus !== 'PASSED') {
      return { allow: false, denyReason: 'scan_pending' };
    }

    // Expiry gate (the safe-default expiry/retention boundary).
    if (this.isExpired(input.file.expiresAt, now) || this.isExpired(input.file.retentionDueAt, now)) {
      return { allow: false, denyReason: 'expired' };
    }

    // The default-deny grant check: a non-revoked grant ≥ capability that applies
    // to this subject (USER for the subject OR ROLE the subject actively holds).
    for (const grant of input.grants) {
      if (grant.revokedAt !== null) continue;
      if (!capabilitySatisfies(grant.capability, input.capability)) continue;
      if (this.grantApplies(grant, input.subject)) {
        return { allow: true, denyReason: null };
      }
    }

    return { allow: false, denyReason: 'not_permitted' };
  }

  private isExpired(boundary: Date | null, now: Date): boolean {
    return boundary !== null && boundary.getTime() <= now.getTime();
  }

  /** Whether a grant applies to the subject (USER for them OR a ROLE they hold). */
  private grantApplies(
    grant: {
      subjectType: string;
      subjectRole: string | null;
      subjectAccountId: string | null;
      subjectGuestId: string | null;
    },
    subject: FileAccessSubject,
  ): boolean {
    if (grant.subjectType === 'USER') {
      if (
        grant.subjectAccountId !== null &&
        subject.accountId !== null &&
        grant.subjectAccountId === subject.accountId
      ) {
        return true;
      }
      if (
        grant.subjectGuestId !== null &&
        subject.guestIdentityId !== null &&
        grant.subjectGuestId === subject.guestIdentityId
      ) {
        return true;
      }
      return false;
    }
    // ROLE grant — the subject must ACTIVELY hold the granted role on the meeting.
    return (
      grant.subjectRole !== null &&
      subject.meetingRoles.includes(grant.subjectRole)
    );
  }
}
