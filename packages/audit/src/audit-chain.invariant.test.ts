import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import { fixedClock } from '@novaflow/shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from './audit-service';

/**
 * TAMPER-EVIDENT + LINEAR-CHAIN (Art. V, PRD §11): the audit log is a per-workspace hash
 * chain. Appends stay linear under concurrency (advisory lock), verify() confirms an intact
 * chain, and any forged INSERT is detected (UPDATE/DELETE are already blocked by DB triggers).
 */
describe.skipIf(!hasTestDb)('AUDIT-CHAIN: append-only + tamper-evident', () => {
  let pool: Pool;
  let audit: AuditService;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    audit = new AuditService(pool, fixedClock('2026-06-15T00:00:00.000Z'));
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;

  it('builds a verifiable chain where each entry links to the previous hash', async () => {
    const ws = await newWs();
    const a = await audit.append({ workspaceId: ws, action: 'node.created', target: 'n1' });
    const b = await audit.append({ workspaceId: ws, action: 'node.deleted', target: 'n1' });
    expect(a.prevHash).toBeNull();
    expect(b.prevHash).toBe(a.hash);
    expect(await audit.verify(ws)).toEqual({ ok: true });
  });

  it('stays linear under concurrent appends', async () => {
    const ws = await newWs();
    await Promise.all(
      Array.from({ length: 12 }, (_, i) => audit.append({ workspaceId: ws, action: `evt.${i}` })),
    );
    const records = await audit.list(ws);
    expect(records).toHaveLength(12);
    // strictly increasing seq, each prevHash equals the prior hash
    for (let i = 1; i < records.length; i += 1) {
      expect(records[i]!.seq).toBeGreaterThan(records[i - 1]!.seq);
      expect(records[i]!.prevHash).toBe(records[i - 1]!.hash);
    }
    expect(await audit.verify(ws)).toEqual({ ok: true });
  });

  it('detects a forged entry inserted directly into the table', async () => {
    const ws = await newWs();
    await audit.append({ workspaceId: ws, action: 'legit.1' });
    await audit.append({ workspaceId: ws, action: 'legit.2' });
    // Forge an INSERT with a bogus hash (UPDATE/DELETE are blocked, but INSERT is not).
    await pool.query(
      `INSERT INTO audit_log (workspace_id, action, prev_hash, hash) VALUES ($1, 'forged', 'not-a-real-prev', 'deadbeef')`,
      [ws],
    );
    const result = await audit.verify(ws);
    expect(result.ok).toBe(false);
    expect(typeof result.brokenAt).toBe('number');
  });

  it('keeps chains isolated per workspace', async () => {
    const w1 = await newWs();
    const w2 = await newWs();
    await audit.append({ workspaceId: w1, action: 'a' });
    await audit.append({ workspaceId: w2, action: 'b' });
    expect((await audit.list(w1))[0]!.prevHash).toBeNull();
    expect((await audit.list(w2))[0]!.prevHash).toBeNull();
    expect(await audit.verify(w1)).toEqual({ ok: true });
    expect(await audit.verify(w2)).toEqual({ ok: true });
  });
});
