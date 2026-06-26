import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AttachmentReaper } from './attachments/attachment-reaper.service';
import { PresenceSweeper } from './presence/presence-sweeper.service';
import { WorkspaceModule } from './workspace.module';

/**
 * Task 6 cutover — the ported NovaFlow background housekeeping jobs as env-guarded NestJS providers in
 * apps/api (replacing the Fastify sync-server's setInterval timers). The interval only runs when
 * WORKSPACE_JOBS_ENABLED=1; here we drive each runOnce() directly and assert the durable effect + the
 * boundary (a not-yet-due row is left untouched). Retention + notification delivery are proven separately.
 */
const hasTestDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace background jobs (NestJS port: presence sweep + attachment reaper)', () => {
  let app: INestApplication;
  let pool: Pool;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.AUTH_DEV_HEADERS = '1';
    const moduleRef = await Test.createTestingModule({ imports: [WorkspaceModule] }).compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.init();
    pool = createPool(process.env.TEST_DATABASE_URL!);
  });
  beforeEach(() =>
    pool.query('TRUNCATE presence, nodes, edges, audit_log, workspaces RESTART IDENTITY CASCADE').then(() => undefined),
  );
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;

  it('presence sweep deletes expired rows and leaves fresh ones', async () => {
    const ws = await newWs();
    const node = (await pool.query<{ id: string }>(`INSERT INTO nodes(workspace_id, type) VALUES ($1,'Task') RETURNING id`, [ws])).rows[0]!.id;
    // One stale viewer (last_seen a day ago → past any expiry window) and one fresh viewer (now).
    await pool.query(
      `INSERT INTO presence(workspace_id, node_id, account_id, last_seen) VALUES ($1,$2,$3, now() - interval '1 day'), ($1,$2,$4, now())`,
      [ws, node, uuidv7(), uuidv7()],
    );

    const removed = await app.get(PresenceSweeper).sweepOnce();
    expect(removed).toBeGreaterThanOrEqual(1);
    const { rows } = await pool.query<{ n: string }>(`SELECT count(*)::text n FROM presence WHERE node_id=$1`, [node]);
    expect(rows[0]!.n).toBe('1'); // only the fresh viewer survives
  });

  it('attachment reaper soft-deletes abandoned pending uploads past TTL, leaves recent ones', async () => {
    const ws = await newWs();
    // Abandoned: pending + created long ago (default upload TTL is 15m). Recent: pending + created now.
    const stale = (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties, created)
         VALUES ($1,'attachment','{"status":"pending","storageKey":"k/stale"}'::jsonb, now() - interval '1 day') RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;
    const fresh = (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties, created)
         VALUES ($1,'attachment','{"status":"pending","storageKey":"k/fresh"}'::jsonb, now()) RETURNING id`,
        [ws],
      )
    ).rows[0]!.id;

    const swept = await app.get(AttachmentReaper).reapOnce();
    expect(swept).toBeGreaterThanOrEqual(1);

    const staleRow = (
      await pool.query<{ deleted: string | null; status: string }>(
        `SELECT deleted, properties->>'status' AS status FROM nodes WHERE id=$1`,
        [stale],
      )
    ).rows[0]!;
    expect(staleRow.deleted).not.toBeNull(); // soft-deleted
    expect(staleRow.status).toBe('removed');

    const freshRow = (
      await pool.query<{ deleted: string | null; status: string }>(
        `SELECT deleted, properties->>'status' AS status FROM nodes WHERE id=$1`,
        [fresh],
      )
    ).rows[0]!;
    expect(freshRow.deleted).toBeNull(); // within TTL — untouched
    expect(freshRow.status).toBe('pending');
  });

  it('reaper is idempotent: a second pass over an already-reaped store sweeps nothing', async () => {
    const ws = await newWs();
    await pool.query(
      `INSERT INTO nodes(workspace_id, type, properties, created)
       VALUES ($1,'attachment','{"status":"pending","storageKey":"k/x"}'::jsonb, now() - interval '1 day')`,
      [ws],
    );
    expect(await app.get(AttachmentReaper).reapOnce()).toBeGreaterThanOrEqual(1);
    expect(await app.get(AttachmentReaper).reapOnce()).toBe(0); // nothing left pending
  });
});
