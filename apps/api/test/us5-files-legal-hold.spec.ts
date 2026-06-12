/**
 * T053 — CRITICAL PATH (SC-007, FR-022): legal hold suppresses retention deletion
 * (delays, never cancels). A held file is SKIPPED by the sweep (blob preserved, state
 * ACTIVE) and remains accessible; once the hold is lifted it becomes deletable.
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { MALWARE_SCAN_PORT } from '../src/files/malware-scan.port.js';
import { FILE_RETENTION_POLICY_PORT } from '../src/files/file-retention-policy.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import { FilesRetentionSweeper } from '../src/files/files-retention.sweeper.js';
import {
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
  connectedHost,
} from './media-helpers.js';
import {
  DriveableMalwareScanAdapter,
  setNextScanResult,
  uploadFile,
} from './files-helpers.js';

/** A driveable retention-policy stub: flip legalHold per the module-level config. */
const holdConfig = { legalHold: true };

@Injectable()
class HoldableRetentionPolicyAdapter {
  async policyFor(fileId: string): Promise<{ retainUntil: Date | null; legalHold: boolean }> {
    void fileId;
    return { retainUntil: null, legalHold: holdConfig.legalHold };
  }
}

describe('US5 — legal hold suppresses deletion (T053, SC-007)', () => {
  let h: Harness;
  let org: TestOrg;
  let sweeper: FilesRetentionSweeper;

  beforeAll(async () => {
    holdConfig.legalHold = true;
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: new RecordingSessionRealtimeAdapter() },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
        { provide: MALWARE_SCAN_PORT, useClass: DriveableMalwareScanAdapter },
        { provide: FILE_RETENTION_POLICY_PORT, useClass: HoldableRetentionPolicyAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
    sweeper = h.app.get(FilesRetentionSweeper);
    setNextScanResult('PASSED');
  });

  afterAll(async () => {
    await h.close();
  });

  it('US5-AS3/AS4: a held due file is preserved; lifting the hold makes it deletable', async () => {
    const host = await connectedHost(h, org, org.owner.accessToken);
    holdConfig.legalHold = true;
    const { fileId } = await uploadFile(h, host.hostToken, host.meeting.id, { scanResult: 'PASSED' });
    // Force due, but the file is also flagged legalHold (the policy hold + the row).
    await h.prisma.file.update({
      where: { id: fileId },
      data: { retentionDueAt: new Date(Date.now() - 1000), legalHold: true },
    });

    // The sweep SKIPS the held file (blob preserved, state ACTIVE).
    const deleted1 = await sweeper.sweepDueFiles();
    void deleted1;
    let file = await h.prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    expect(file.lifecycleState).toBe('ACTIVE'); // preserved (hold suppresses deletion)

    // Lift the hold (both the policy stub + the row).
    holdConfig.legalHold = false;
    await h.prisma.file.update({ where: { id: fileId }, data: { legalHold: false } });

    const deleted2 = await sweeper.sweepDueFiles();
    expect(deleted2).toBeGreaterThanOrEqual(1);
    file = await h.prisma.file.findUniqueOrThrow({ where: { id: fileId } });
    expect(file.lifecycleState).toBe('EXPIRED_DELETED'); // now deletable
  });
});
