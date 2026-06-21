import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { MediaActor } from '../audit/media-events.js';
import { RecordingEvents } from '../audit/recording-events.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  OBJECT_STORAGE_PORT,
  type ObjectStoragePort,
} from './object-storage.port.js';
import type { RecordingVerifyDto } from './dto/recording.dto.js';

/**
 * T043 — the integrity-verify service (US4, FR-016). Re-hash the stored media and
 * compare to the recorded contentHash: on MATCH set integrityVerifiedAt + record
 * recording.integrity_verified; on MISMATCH set integrityMismatch=true + record
 * recording.integrity_mismatch (and the serve endpoint then refuses with 409
 * RECORDING_INTEGRITY_FAILED — wired in recording-access.service.ts). The service
 * exposes NO update/delete of the contentHash/integrity/lifecycle fields beyond
 * setting integrityVerifiedAt/integrityMismatch (append-only by convention; the
 * durable hash-chained store + DB triggers are feature 009).
 */
@Injectable()
export class RecordingIntegrityService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
    @Inject(OBJECT_STORAGE_PORT) private readonly storage: ObjectStoragePort,
  ) {}

  async verify(input: {
    orgId: string;
    recordingId: string;
    actor: MediaActor;
    correlationId: string;
  }): Promise<RecordingVerifyDto> {
    const recording = await this.prisma.recording.findFirst({
      where: { id: input.recordingId, organizationId: input.orgId },
    });
    if (recording === null) throw notFound();
    if (recording.status === 'DELETED_BY_RETENTION') throw recordingDeletedByRetention();
    if (
      recording.status !== 'FINALIZED' ||
      recording.storageKey === null ||
      recording.contentHash === null
    ) {
      throw recordingNotFinalized();
    }

    const bytes = await this.storage.get({ key: recording.storageKey });
    const verifiedAt = new Date();

    // A null result here (for a FINALIZED recording whose storageKey is still set)
    // means the stored ciphertext could not be read/decrypted — the bytes were
    // tampered/corrupted. That is an integrity MISMATCH, not a deletion (the
    // retention delete nulls storageKey, which is handled above).
    const rehash =
      bytes === null
        ? null
        : createHash('sha256').update(Buffer.from(bytes)).digest('hex');
    const integrityOk = rehash !== null && rehash === recording.contentHash;

    if (integrityOk) {
      await this.prisma.recording.update({
        where: { id: recording.id },
        data: { integrityVerifiedAt: verifiedAt },
      });
      await this.audit.record(
        RecordingEvents.integrityVerified({
          organizationId: recording.organizationId,
          actor: input.actor,
          recordingId: recording.id,
          correlationId: input.correlationId,
        }),
      );
      await this.appendLifecycle(recording, input.actor, 'INTEGRITY_VERIFIED', input.correlationId);
    } else {
      await this.prisma.recording.update({
        where: { id: recording.id },
        data: { integrityMismatch: true },
      });
      await this.audit.record(
        RecordingEvents.integrityMismatch({
          organizationId: recording.organizationId,
          actor: input.actor,
          recordingId: recording.id,
          correlationId: input.correlationId,
        }),
      );
      await this.appendLifecycle(recording, input.actor, 'INTEGRITY_MISMATCH', input.correlationId);
    }

    return { integrityOk, verifiedAt: verifiedAt.toISOString() };
  }

  private async appendLifecycle(
    recording: { id: string; organizationId: string; mediaSessionId: string; meetingId: string },
    actor: MediaActor,
    eventType: 'INTEGRITY_VERIFIED' | 'INTEGRITY_MISMATCH',
    cid: string,
  ): Promise<void> {
    await this.prisma.recordingLifecycleEvent.create({
      data: {
        organizationId: recording.organizationId,
        recordingId: recording.id,
        mediaSessionId: recording.mediaSessionId,
        meetingId: recording.meetingId,
        eventType,
        actorType: actor.actorType,
        actorAccountId: actor.actorType === 'ACCOUNT' ? actor.actorAccountId : null,
        actorGuestId: actor.actorType === 'GUEST' ? actor.actorGuestId : null,
        correlationId: cid,
      },
    });
  }
}

function notFound(): AppException {
  return new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found');
}
function recordingNotFinalized(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'RECORDING_NOT_FINALIZED',
    'This recording has no finalized media to verify',
  );
}
function recordingDeletedByRetention(): AppException {
  return new AppException(
    HttpStatus.CONFLICT,
    'RECORDING_DELETED_BY_RETENTION',
    'This recording was deleted per the retention policy',
  );
}
