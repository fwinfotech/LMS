import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import type {
  AttendanceVerdictDecision,
  AttendanceVerdictPort,
} from '../templates/attendance-verdict.port.js';

/**
 * T053 — the REAL AttendanceVerdictPort adapter (feature 013). Supplies the real verdict
 * for 011's ATTENDANCE / CERTIFICATE required steps (replacing the safe default), read via
 * the raw global PRISMA so there is NO TemplatesModule→AttendanceModule import cycle (the
 * adapter touches only Prisma). 011's RequiredStepsService / MeetingRequiredStep are
 * UNCHANGED — this only changes the verdict the gate composes (Article XI).
 *
 *  - ATTENDANCE: ALLOWED (source 'ATTENDANCE_FINALIZED') once the meeting's sessions have
 *    finalized AttendanceRecords (finalizedAt set); BLOCKED otherwise (the gate still holds).
 *  - CERTIFICATE: ALLOWED (source 'CERTIFICATES_ISSUED') once issuance has run for the
 *    meeting's present subjects — i.e. every effective-PRESENT record has a certificate;
 *    BLOCKED otherwise. A meeting with no present subjects (nothing to certify) but a
 *    finalized session is ALLOWED (the obligation is satisfied vacuously).
 */
@Injectable()
export class AttendanceVerdictAdapter implements AttendanceVerdictPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async evaluateForRequiredStep(input: {
    meetingId: string;
    stepType: string;
  }): Promise<AttendanceVerdictDecision> {
    if (input.stepType === 'ATTENDANCE') {
      return this.attendanceVerdict(input.meetingId);
    }
    if (input.stepType === 'CERTIFICATE') {
      return this.certificateVerdict(input.meetingId);
    }
    // Not an attendance/certificate step — preserve the prior safe default.
    return { outcome: 'ALLOWED', source: 'RECORDED' };
  }

  private async attendanceVerdict(
    meetingId: string,
  ): Promise<AttendanceVerdictDecision> {
    const records = await this.prisma.attendanceRecord.findMany({
      where: { meetingId },
      select: { finalizedAt: true },
    });
    // ALLOWED once there is at least one finalized record AND none are still unfinalized.
    const anyFinalized = records.some((r) => r.finalizedAt !== null);
    const allFinalized = records.length > 0 && records.every((r) => r.finalizedAt !== null);
    if (anyFinalized && allFinalized) {
      return { outcome: 'ALLOWED', source: 'ATTENDANCE_FINALIZED' };
    }
    return { outcome: 'BLOCKED', source: 'ATTENDANCE_NOT_FINALIZED' };
  }

  private async certificateVerdict(
    meetingId: string,
  ): Promise<AttendanceVerdictDecision> {
    const records = await this.prisma.attendanceRecord.findMany({
      where: { meetingId },
      select: {
        finalizedAt: true,
        overrideVerdict: true,
        derivedVerdict: true,
        certificate: { select: { id: true } },
      },
    });
    if (records.length === 0 || records.some((r) => r.finalizedAt === null)) {
      return { outcome: 'BLOCKED', source: 'ATTENDANCE_NOT_FINALIZED' };
    }
    // Every effective-PRESENT subject must hold a certificate (issuance has run).
    const presentMissingCert = records.some((r) => {
      const effective = r.overrideVerdict ?? r.derivedVerdict;
      return effective === 'PRESENT' && r.certificate === null;
    });
    if (presentMissingCert) {
      return { outcome: 'BLOCKED', source: 'CERTIFICATES_NOT_ISSUED' };
    }
    return { outcome: 'ALLOWED', source: 'CERTIFICATES_ISSUED' };
  }
}
