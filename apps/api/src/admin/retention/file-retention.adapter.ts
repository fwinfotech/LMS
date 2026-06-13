import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../../database/database.module.js';
import {
  DefaultFileRetentionPolicyAdapter,
  type FileRetentionDecision,
  type FileRetentionPolicyPort,
} from '../../files/file-retention-policy.port.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * T028 — the REAL org-backed FILE retention adapter (US4; fills the 010 seam). Implements
 * the FROZEN `FileRetentionPolicyPort` exactly (same `policyFor(fileId)` signature) —
 * the binding swaps, files.service.ts + the sweeper are UNCHANGED. When the org has a
 * FILE `RetentionPolicy` row it supplies `retainUntil = file.createdAt + orgDays` (fed
 * into `computeFileRetentionDueAt` alongside the file's own expiresAt); with no row it
 * DELEGATES to the default adapter (no separate retainUntil — the file's own env-window
 * expiresAt drives the due time) so behavior is unchanged until configured. `legalHold`
 * stays the per-row column the sweeper reads (US5 sets it).
 */
@Injectable()
export class FileRetentionAdapter implements FileRetentionPolicyPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly fallback: DefaultFileRetentionPolicyAdapter,
  ) {}

  async policyFor(fileId: string): Promise<FileRetentionDecision> {
    const file = await this.prisma.file.findUnique({
      where: { id: fileId },
      select: { organizationId: true, createdAt: true },
    });
    if (file === null) {
      return this.fallback.policyFor(fileId);
    }
    const policy = await this.prisma.retentionPolicy.findUnique({
      where: {
        organizationId_dataClass: {
          organizationId: file.organizationId,
          dataClass: 'FILE',
        },
      },
    });
    if (policy === null || policy.mode !== 'DAYS' || policy.retentionDays === null) {
      return this.fallback.policyFor(fileId);
    }
    const retainUntil = new Date(
      file.createdAt.getTime() + policy.retentionDays * DAY_MS,
    );
    return { retainUntil, legalHold: false };
  }
}
