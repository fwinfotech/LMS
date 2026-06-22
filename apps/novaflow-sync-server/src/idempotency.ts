import type { Pool } from '@repo/novaflow-database';
import type { FastifyInstance } from 'fastify';

const IN_FLIGHT = 0;

/**
 * Idempotency-Key support (Art. VI exactly-once). Claim-first: a row is inserted before the
 * handler runs; concurrent duplicates lose the claim and either replay the finalized response
 * or get 409 (in-progress). On success the row is finalized; on failure the claim is released
 * so the client can retry.
 */
export function registerIdempotency(app: FastifyInstance, pool: Pool): void {
  app.addHook('preHandler', async (req, reply) => {
    if (req.method !== 'POST') return;
    const raw = req.headers['idempotency-key'];
    if (!raw) return;
    const key = Array.isArray(raw) ? raw[0]! : raw;
    const workspaceId = req.principal?.workspaceId ?? 'global';

    const claim = await pool.query(
      `INSERT INTO idempotency_keys (workspace_id, key, status) VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id, key) DO NOTHING RETURNING key`,
      [workspaceId, key, IN_FLIGHT],
    );
    if ((claim.rowCount ?? 0) > 0) {
      req.idempotencyKey = key;
      return;
    }

    const existing = await pool.query<{ status: number; response: unknown }>(
      `SELECT status, response FROM idempotency_keys WHERE workspace_id = $1 AND key = $2`,
      [workspaceId, key],
    );
    const row = existing.rows[0];
    if (row && row.status >= 200) {
      reply.header('idempotent-replay', 'true');
      return reply.status(row.status).send(row.response);
    }
    reply.header('idempotent-replay', 'in-progress');
    return reply
      .status(409)
      .send({ error: { code: 'CONFLICT', message: 'Request already in progress' }, meta: {} });
  });

  app.addHook('onSend', async (req, reply, payload) => {
    const key = req.idempotencyKey;
    if (!key) return payload;
    const workspaceId = req.principal?.workspaceId ?? 'global';
    if (reply.statusCode >= 200 && reply.statusCode < 300) {
      await pool.query(
        `UPDATE idempotency_keys SET status = $3, response = $4::jsonb WHERE workspace_id = $1 AND key = $2`,
        [workspaceId, key, reply.statusCode, typeof payload === 'string' ? payload : JSON.stringify(payload)],
      );
    } else {
      await pool.query(
        `DELETE FROM idempotency_keys WHERE workspace_id = $1 AND key = $2 AND status = ${IN_FLIGHT}`,
        [workspaceId, key],
      );
    }
    return payload;
  });
}
