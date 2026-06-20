import { forwardRef, Inject, Injectable } from '@nestjs/common';

import type { ManifestSourcePort } from '../application/import-processor';
import { ImportProcessor } from '../application/import-processor';
import type { ImportQueuePort } from '../domain/ports';

/**
 * Default import-queue adapter (052). Drives the idempotent {@link ImportProcessor} in-process after the
 * upload is registered. In a horizontally-scaled deployment this is swapped for a BullMQ enqueue + a
 * worker consumer that calls the same `ImportProcessor.process(packageId)` (idempotent on packageId,
 * retry-safe with DLQ) — the processor body is identical, so the queueing strategy is a pure adapter swap.
 */
@Injectable()
export class InProcessImportQueueAdapter implements ImportQueuePort {
  constructor(
    @Inject(forwardRef(() => ImportProcessor)) private readonly processor: ImportProcessor,
  ) {}

  async enqueueImport(packageId: string): Promise<void> {
    await this.processor.process(packageId);
  }
}

/**
 * Default manifest source (052). Reading the manifest requires unzipping the uploaded SCORM/xAPI package
 * from object storage — that real-unzip integration is deferred (delivered-as-is per the plan). Returns
 * `null` (→ the package is rejected `manifest_missing`) until the unzip adapter is wired; tests inject a
 * fake source with the manifest bytes inline. This keeps the slice fail-closed (no playable package
 * without a parsed manifest, INV-4) rather than silently importing un-parsed content.
 */
@Injectable()
export class NullManifestSourceAdapter implements ManifestSourcePort {
  async readManifest(): Promise<{ filename: string; content: string } | null> {
    return null;
  }
}
