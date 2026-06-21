import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import { sha256Hex } from './certificate.service.js';
import type { CertificateVerificationDto } from './dto/certificate.dto.js';

/**
 * T067 — the PUBLIC certificate verification (US6; FR-025). Resolves a certificate by
 * sha256(:token) = verifyTokenHash (the raw token is never stored; the server re-hashes
 * and looks up — the 008 access-token rule). Returns ONLY the non-sensitive verifiable
 * details (data-minimization): never the org id, never other certificates, never content,
 * never the token hash. Tenant isolation is by construction — the lookup is by token hash
 * alone, no org context accepted or leaked. NOT audited (a verification read is not a
 * trust-relevant state change). Always returns a result (the controller maps to 200).
 */
@Injectable()
export class CertificateVerifyService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async verify(rawToken: string): Promise<CertificateVerificationDto> {
    const verifyTokenHash = sha256Hex(rawToken);
    const cert = await this.prisma.certificate.findUnique({
      where: { verifyTokenHash },
      select: {
        status: true,
        subjectDisplayName: true,
        criteriaMet: true,
        issuedAt: true,
        revokedAt: true,
        meetingId: true,
        mediaSessionId: true,
      },
    });

    if (cert === null) {
      return { valid: false, status: 'NOT_VALID_UNKNOWN' };
    }

    const session = await this.sessionHeader(cert.meetingId);

    if (cert.status === 'REVOKED') {
      return {
        valid: false,
        status: 'NOT_VALID_REVOKED',
        subjectDisplayName: cert.subjectDisplayName,
        session,
        issuedAt: cert.issuedAt.toISOString(),
        ...(cert.revokedAt !== null ? { revokedAt: cert.revokedAt.toISOString() } : {}),
      };
    }

    return {
      valid: true,
      status: 'VALID',
      subjectDisplayName: cert.subjectDisplayName,
      session,
      criteriaMet: (cert.criteriaMet ?? {}) as Record<string, unknown>,
      issuedAt: cert.issuedAt.toISOString(),
    };
  }

  /** A non-PII session label (meeting title + the session date) — never other org data. */
  private async sessionHeader(
    meetingId: string,
  ): Promise<{ meetingTitle: string; sessionDate: string }> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { title: true, startedAt: true, createdAt: true },
    });
    const date = (meeting?.startedAt ?? meeting?.createdAt ?? new Date())
      .toISOString()
      .slice(0, 10);
    return { meetingTitle: meeting?.title ?? 'Session', sessionDate: date };
  }
}
