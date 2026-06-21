import 'reflect-metadata';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Keep request logs out of test output.
process.env['LOG_LEVEL'] = 'silent';

// Deterministic test environment (T015 env loader reads these once per
// worker). The dev Postgres container backs the integration suites.
process.env['NODE_ENV'] ??= 'test';
process.env['DATABASE_URL'] ??=
  'postgresql://videomeet:videomeet@localhost:5434/videomeet';
process.env['JWT_SECRET'] ??= Buffer.alloc(32, 7).toString('base64');
process.env['MFA_ENC_KEY'] ??= Buffer.alloc(32, 9).toString('base64');
process.env['EMAIL_TRANSPORT'] = 'dev';
process.env['TERMS_CURRENT_VERSION'] ??= '2026-06-01';

// argon2id stays argon2id in tests, but with reduced cost so suites finish
// quickly (the PHC string records parameters, so verification still works).
process.env['ARGON2_M_KIB'] ??= '64';
process.env['ARGON2_T'] ??= '1';
process.env['ARGON2_P'] ??= '1';

// Feature 004 — the gate suite needs NO running media server, Redis, or socket
// server (R1/R8). SESSION_REALTIME_ENABLED=false ⇒ the /session gateway is not
// mounted (integration tests bind a recording SessionRealtimePort adapter);
// empty LIVEKIT_* ⇒ the MediaServerPort default adapter mints tokens locally and
// never connects (serverUrl null).
process.env['SESSION_REALTIME_ENABLED'] = 'false';
process.env['LIVEKIT_URL'] ??= '';
process.env['LIVEKIT_API_KEY'] ??= '';
process.env['LIVEKIT_API_SECRET'] ??= '';

// Feature 006 — the chat retention sweeper is exercised by DIRECT invocation
// (us6-chat-retention-tombstone calls sweepDueMessages()), never by its @Cron
// tick. Disabling the cron keeps the multi-minute suite deterministic: otherwise
// EVERY_MINUTE ticks fire against the shared dev DB and an in-flight sweep
// transaction can reject as an unhandled rejection when a suite's afterAll closes
// the app/pg pool mid-tick (Article X — server-authoritative, not timing-dependent).
process.env['CHAT_RETENTION_SWEEP_ENABLED'] = 'false';

// Feature 008 — the recording retention sweeper is exercised by DIRECT invocation
// (sweepDueRecordings()), never by its @Cron tick (Article X — server-authoritative,
// not timing-dependent). The object store is the filesystem-fallback adapter at an
// OS temp dir (real AES-256-GCM encrypted files — encrypt-at-rest + the re-hash
// integrity check run against real bytes), so no live cloud is contacted and no
// recording blob lands in the repo. The encrypt-at-rest key reuses the MFA shape.
process.env['RECORDING_RETENTION_SWEEP_ENABLED'] = 'false';
process.env['RECORDING_ENC_KEY'] ??= Buffer.alloc(32, 5).toString('base64');
process.env['RECORDING_STORAGE_DIR'] ??= join(
  tmpdir(),
  `videomeet-recordings-${process.pid}`,
);

// Feature 032 — the @Public SCIM 2.0 provisioning surface (/scim/v2/*) is enabled in tests so
// the inbound provisioning/deprovisioning invariants are exercised (the default is false; a
// per-connection bearer still gates each request — this is only the platform kill switch).
process.env['SCIM_PROVISIONING_ENABLED'] = 'true';
