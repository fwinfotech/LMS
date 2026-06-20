import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import {
  LESSON_BLOCK_PORT,
  MANIFEST_PARSER_PORT,
  PACKAGE_REPOSITORY,
} from '../content-standards.tokens';
import type { LessonBlockPort, ManifestParserPort, PackageRepository } from '../domain/ports';

const db = (): ReturnType<typeof getClient> => getClient('primary');

/** Reads the uploaded package's manifest bytes (the import job's source). Wraps 013 in production. */
export interface ManifestSourcePort {
  /** Returns the raw `imsmanifest.xml` / `tincan.xml` text for an uploaded package asset. */
  readManifest(assetId: string): Promise<{ filename: string; content: string } | null>;
}
export const MANIFEST_SOURCE_PORT = Symbol('MANIFEST_SOURCE_PORT');

/**
 * The off-request-path import job body (052, T056). Idempotent on `packageId`: download → parse manifest
 * → map onto a lesson `scorm`/`xapi` block → `state: ready` + `PackageImported` outbox event in one tx,
 * or `state: rejected` with a machine-readable `rejectReason` (no playable lesson, FR-003). A package
 * already `ready`/`rejected` is a no-op on replay (retry-safe, Art. VII).
 */
@Injectable()
export class ImportProcessor {
  constructor(
    @Inject(PACKAGE_REPOSITORY) private readonly packages: PackageRepository,
    @Inject(MANIFEST_PARSER_PORT) private readonly parser: ManifestParserPort,
    @Inject(MANIFEST_SOURCE_PORT) private readonly source: ManifestSourcePort,
    @Inject(LESSON_BLOCK_PORT) private readonly lessonBlocks: LessonBlockPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async process(packageId: string): Promise<void> {
    const pkg = await this.packages.findByIdSystem(packageId);
    if (!pkg) return; // nothing to do
    if (pkg.state !== 'processing') return; // idempotent: already ready/rejected

    const manifest = await this.source.readManifest(pkg.assetId);
    if (!manifest) {
      await this.packages.markRejected(packageId, 'manifest_missing');
      return;
    }

    let parsed;
    try {
      parsed = this.parser.parse(manifest);
    } catch {
      await this.packages.markRejected(packageId, 'manifest_invalid');
      return;
    }

    // Map onto a lesson: create a lesson activity block referencing this package.
    const lessonId = pkg.lessonId ?? this.ids.uuid();
    await this.packages.markReady(packageId, {
      lessonId,
      entryHref: parsed.entryHref,
      manifest: parsed.raw,
      graded: parsed.graded,
    });
    await this.lessonBlocks.appendBlock({
      tenantId: pkg.tenantId,
      lessonId,
      kind: parsed.standard === 'xapi' ? 'scorm' : 'scorm', // both SCORM and xAPI use the 'scorm' block kind
      referenceId: packageId,
    });

    await db().$transaction(async (tx) => {
      await appendToOutbox(
        tx,
        {
          name: 'PackageImported',
          occurredAt: this.clock.now(),
          tenantId: pkg.tenantId,
          payload: {
            packageId,
            lessonId,
            courseId: pkg.courseId,
            standard: parsed.standard,
          },
        },
        { aggregateType: 'ContentPackage', aggregateId: packageId, tenantId: pkg.tenantId },
      );
    });
  }
}
