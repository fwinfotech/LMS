import { createHash, randomBytes } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { VmCertificate, MediaSession, PrismaClient } from '@repo/database';
import { Prisma } from '@repo/database';
import { correlationId as newCorrelationId } from '@repo/conferencing-domain';

import { AttendanceEvents } from '../audit/attendance-events.js';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { buildPage, pageLimit } from '../common/pagination.js';
import { PRISMA } from '../database/database.module.js';
import { effectiveVerdict, toCertificateDto } from './attendance.mappers.js';
import {
  CERTIFICATE_BRANDING_PORT,
  type CertificateBranding,
  type CertificateBrandingPort,
} from './certificate-branding.port.js';
import {
  CERTIFICATE_NOTIFICATION_PORT,
  type CertificateNotificationPort,
} from './certificate-notification.port.js';
import { qrSvg } from './certificate-qr.js';
import type {
  CertificateDto,
  CertificateIssuanceResultDto,
  CertificateListDto,
} from './dto/certificate.dto.js';

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function verifyUrlFor(rawToken: string): string {
  return `/verify/certificates/${rawToken}`;
}

/**
 * T061/T069 — certificate issuance (idempotent), listing, and revocation (US5/US6;
 * FR-022..FR-026). Issuance creates a certificate for EVERY effective-PRESENT subject of a
 * session and NO other, keyed by the unique (organizationId, mediaSessionId, subjectKey) so
 * a re-run mints no duplicate and reuses the identity (the raw token is generated once and
 * stored only as its sha256 hash). Revocation flips status (issuance facts persist) and is
 * attributed + audited. Reads/writes the raw global PRISMA (it is session-scoped; the admin
 * controller enforces tenant + host own-scope before calling).
 */
@Injectable()
export class CertificateService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    @Inject(CERTIFICATE_NOTIFICATION_PORT)
    private readonly certificateNotifications: CertificateNotificationPort,
    @Inject(CERTIFICATE_BRANDING_PORT)
    private readonly certificateBranding: CertificateBrandingPort,
  ) {}

  /** Issue certificates for all effective-PRESENT subjects of a session (idempotent). */
  async issueForSession(
    session: MediaSession,
    actorAccountId: string | null,
    correlationId?: string,
  ): Promise<CertificateIssuanceResultDto> {
    const corr = correlationId ?? newCorrelationId();
    const records = await this.prisma.vmAttendanceRecord.findMany({
      where: { mediaSessionId: session.id },
      include: { certificate: true },
    });

    const items: CertificateDto[] = [];
    const newlyCreated: VmCertificate[] = [];
    let created = 0;
    let issued = 0;
    let skippedNotPresent = 0;

    for (const record of records) {
      if (effectiveVerdict(record) !== 'PRESENT') {
        skippedNotPresent += 1;
        continue;
      }
      issued += 1;

      if (record.certificate !== null) {
        // Already certified — reuse the identity, mint NO new token.
        items.push(toCertificateDto(record.certificate));
        continue;
      }

      const rawToken = randomBytes(32).toString('base64url');
      const verifyTokenHash = sha256Hex(rawToken);
      const criteriaMet = {
        ...(record.appliedMinMinutes !== null ? { minMinutes: record.appliedMinMinutes } : {}),
        ...(record.appliedMinPercent !== null ? { minPercent: record.appliedMinPercent } : {}),
        creditedMinutes: Math.round(record.creditedDurationSec / 60),
        effectiveMinutes: Math.round(record.effectiveLengthSec / 60),
      };

      let cert: VmCertificate;
      try {
        cert = await this.prisma.vmCertificate.create({
          data: {
            organizationId: session.organizationId,
            mediaSessionId: session.id,
            meetingId: session.meetingId,
            attendanceRecordId: record.id,
            subjectKey: record.resolvedIdentityKey,
            subjectAccountId: record.accountId,
            subjectGuestId: record.guestIdentityId,
            subjectDisplayName: record.displayName,
            criteriaMet,
            verifyTokenHash,
            issuedByActorType: actorAccountId !== null ? 'ACCOUNT' : 'SYSTEM',
            issuedByAccountId: actorAccountId,
            correlationId: corr,
          },
        });
      } catch (err) {
        // A concurrent issuance won the unique (org, session, subject) — reuse it (idempotent).
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          const existing = await this.prisma.vmCertificate.findFirst({
            where: {
              organizationId: session.organizationId,
              mediaSessionId: session.id,
              subjectKey: record.resolvedIdentityKey,
            },
          });
          if (existing !== null) {
            items.push(toCertificateDto(existing));
            continue;
          }
        }
        throw err;
      }

      created += 1;
      newlyCreated.push(cert);
      await this.audit.record(
        AttendanceEvents.certificateIssued({
          organizationId: session.organizationId,
          actor:
            actorAccountId !== null
              ? { actorType: 'ACCOUNT', actorAccountId }
              : { actorType: 'SYSTEM' },
          mediaSessionId: session.id,
          certificateId: cert.id,
          subjectKey: cert.subjectKey,
          criteriaMet,
          correlationId: corr,
        }),
      );

      // The raw verify URL + QR are returned ONLY for newly-created items (the token is
      // never re-derivable thereafter — only its hash is stored).
      items.push(
        toCertificateDto(cert, {
          verifyUrl: verifyUrlFor(rawToken),
          qrSvg: qrSvg(verifyUrlFor(rawToken)),
        }),
      );
    }

    // Feature 016 (T057): fire one certificate-ready delivery intent per NEWLY-created
    // certificate, after issuance committed. Idempotent (deduped per subject+certificate)
    // so a re-run that mints no new cert fires nothing. Certificate issuance is untouched.
    for (const cert of newlyCreated) {
      await this.certificateNotifications.certificateReady({
        organizationId: cert.organizationId,
        certificateId: cert.id,
        sessionId: cert.mediaSessionId,
        meetingId: cert.meetingId,
        subjectAccountId: cert.subjectAccountId,
        subjectGuestId: cert.subjectGuestId,
        correlationId: corr,
      });
    }

    const branding = await this.certificateBranding.resolve({
      organizationId: session.organizationId,
    });
    const brandedItems = items.map((item) => stampBranding(item, branding));
    return {
      mediaSessionId: session.id,
      issued,
      created,
      skippedNotPresent,
      items: brandedItems,
    };
  }

  /** List a session's / meeting's certificates (read; tenant + host own-scope upstream). */
  async list(input: {
    organizationId: string;
    meetingId?: string;
    mediaSessionId?: string;
    status?: 'ISSUED' | 'REVOKED';
    hostMeetingIds: string[] | null;
    cursor?: string;
    limit?: number;
  }): Promise<CertificateListDto> {
    const limit = pageLimit(input.limit);
    const and: Prisma.VmCertificateWhereInput[] = [{ organizationId: input.organizationId }];
    if (input.meetingId !== undefined) and.push({ meetingId: input.meetingId });
    if (input.mediaSessionId !== undefined) and.push({ mediaSessionId: input.mediaSessionId });
    if (input.status !== undefined) and.push({ status: input.status });
    if (input.hostMeetingIds !== null) and.push({ meetingId: { in: input.hostMeetingIds } });

    const rows = await this.prisma.vmCertificate.findMany({
      where: { AND: and },
      orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(input.cursor !== undefined ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    });
    const page = buildPage(rows, limit, (row) => toCertificateDto(row));
    const branding = await this.certificateBranding.resolve({
      organizationId: input.organizationId,
    });
    return {
      items: page.items.map((item) => stampBranding(item, branding)),
      nextCursor: page.nextCursor,
    };
  }

  /** Revoke a certificate (idempotent no-op if already revoked); attributed + audited. */
  async revoke(input: {
    organizationId: string;
    certificateId: string;
    actorAccountId: string;
    reason?: string;
    correlationId?: string;
  }): Promise<CertificateDto> {
    const corr = input.correlationId ?? newCorrelationId();
    const cert = await this.prisma.vmCertificate.findFirst({
      where: { id: input.certificateId, organizationId: input.organizationId },
    });
    if (cert === null) throw notFound();

    // Idempotent: an already-revoked certificate returns the same body, no second event.
    if (cert.status === 'REVOKED') {
      return toCertificateDto(cert);
    }

    const updated = await this.prisma.vmCertificate.update({
      where: { id: cert.id },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
        revokedByAccountId: input.actorAccountId,
        revokeReason: input.reason ?? null,
      },
    });

    await this.audit.record(
      AttendanceEvents.certificateRevoked({
        organizationId: input.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: input.actorAccountId },
        mediaSessionId: cert.mediaSessionId,
        certificateId: cert.id,
        reason: input.reason ?? null,
        correlationId: corr,
      }),
    );

    return toCertificateDto(updated);
  }

  /** Resolve a certificate's meeting (for the controller's host own-scope check). */
  async meetingOf(
    organizationId: string,
    certificateId: string,
  ): Promise<{ meetingId: string } | null> {
    return this.prisma.vmCertificate.findFirst({
      where: { id: certificateId, organizationId },
      select: { meetingId: true },
    });
  }

  /**
   * Feature 037 — mint a COMPLETION certificate (a 013 Certificate row) inside the caller's
   * transaction `tx`, for a learner who PASSED a cohort. REUSES the exact 013 minting primitives
   * (the once-generated raw token stored only as its sha256 hash; the UNCHANGED public
   * /verify/certificates/:token surface; toCertificateDto) so a completion certificate verifies
   * identically to a per-session one. The completion FACTS (creditValue, grade, the cohort id +
   * sessions attended, an optional expiry) ride `criteriaMet` — PII-free, NEVER a token. It is
   * keyed to a REPRESENTATIVE attendance record the caller resolved (a record the learner attended
   * in one of the cohort's sessions, with NO existing certificate — the Certificate.
   * attendanceRecordId @unique 1:1). The caller (the courses certificate service) owns the
   * NO-CERTIFICATE-BEFORE-COMPLETION gate (outcome=PASSED + no prior completion certificate) and
   * records the `completion.certificate_issued` audit; this method does NOT emit an
   * attendance.* event (a completion certificate is a distinct construct). Returns the minted cert
   * + its raw verify URL/QR (returned ONCE — only the hash is stored). */
  async issueCompletionCertificate(
    tx: Prisma.TransactionClient,
    params: {
      record: {
        id: string;
        organizationId: string;
        mediaSessionId: string;
        meetingId: string;
        resolvedIdentityKey: string;
        accountId: string | null;
        guestIdentityId: string | null;
        displayName: string;
      };
      criteriaMet: Prisma.InputJsonValue;
      actorAccountId: string | null;
      correlationId: string;
    },
  ): Promise<{ certificate: VmCertificate; verifyUrl: string }> {
    const rawToken = randomBytes(32).toString('base64url');
    const verifyTokenHash = sha256Hex(rawToken);
    const cert = await tx.vmCertificate.create({
      data: {
        organizationId: params.record.organizationId,
        mediaSessionId: params.record.mediaSessionId,
        meetingId: params.record.meetingId,
        attendanceRecordId: params.record.id,
        subjectKey: params.record.resolvedIdentityKey,
        subjectAccountId: params.record.accountId,
        subjectGuestId: params.record.guestIdentityId,
        subjectDisplayName: params.record.displayName,
        criteriaMet: params.criteriaMet,
        verifyTokenHash,
        issuedByActorType: params.actorAccountId !== null ? 'ACCOUNT' : 'SYSTEM',
        issuedByAccountId: params.actorAccountId,
        correlationId: params.correlationId,
      },
    });
    return { certificate: cert, verifyUrl: verifyUrlFor(rawToken) };
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'VmCertificate not found');
}

/**
 * Feature 017 (T049) — stamp the org's certificate branding (name + logo) onto a
 * certificate presentation DTO. The certificate identity/verification fields are
 * untouched; these are presentation values only (safe default = org name, no logo).
 */
function stampBranding(item: CertificateDto, branding: CertificateBranding): CertificateDto {
  return {
    ...item,
    brandOrganizationName: branding.organizationName,
    brandLogoUrl: branding.logoUrl,
  };
}
