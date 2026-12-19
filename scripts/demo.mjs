#!/usr/bin/env node
// `pnpm demo` — run Femto LMS locally with demo data.
//
// 1. creates .env from .env.example on first run
// 2. starts Postgres + Redis with `docker compose up -d --wait` (set DEMO_SKIP_DOCKER=1 to use your own)
// 3. creates the schema, append-only triggers and demo organization
// 4. builds the API, worker and the packages the web apps need
// 5. starts the API, seeds demo accounts and courses through it, then starts the worker, web and admin
//
// Ctrl-C stops everything this script started. Postgres and Redis keep running: `docker compose down`.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_ORG_ID = '00000000-0000-7000-8000-000000000001';

const log = (msg) => process.stdout.write(`\n\x1b[1m▸ ${msg}\x1b[0m\n`);

function loadEnv() {
  const file = join(root, '.env');
  if (!existsSync(file)) {
    copyFileSync(join(root, '.env.example'), file);
    log('Created .env from .env.example');
  }
  const env = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && m[2] !== '') env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return { ...env, ...process.env };
}

const env = loadEnv();
const port = env.PORT ?? '3000';
const apiUrl = `http://localhost:${port}`;

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit', ...opts });
  if (r.status !== 0) {
    process.stderr.write(`\nFailed: ${cmd} ${args.join(' ')}\n`);
    process.exit(r.status ?? 1);
  }
}

const children = [];
function start(name, cmd, args, opts = {}) {
  const child = spawn(cmd, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  const prefix = `[${name}] `;
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (buf) => {
      for (const line of buf.toString().split('\n'))
        if (line.trim()) process.stdout.write(prefix + line + '\n');
    });
  }
  child.on('exit', (code) => {
    if (!shuttingDown) {
      process.stderr.write(`${prefix}exited with code ${code}; stopping the demo.\n`);
      shutdown(1);
    }
  });
  children.push(child);
  return child;
}

let shuttingDown = false;
function shutdown(code = 0) {
  shuttingDown = true;
  for (const c of children) c.kill('SIGTERM');
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function waitForHealth(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${apiUrl}/v1/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`API did not become healthy at ${apiUrl} within ${timeoutMs / 1000}s`);
}

if (env.DEMO_SKIP_DOCKER !== '1') {
  log('Starting Postgres and Redis (docker compose)');
  run('docker', ['compose', 'up', '-d', '--wait']);
}

log('Preparing the database');
run('pnpm', ['--filter', '@repo/database', 'db:generate']);
run('pnpm', ['--filter', '@repo/database', 'db:setup']);

log('Building the API, worker and web dependencies');
run('pnpm', [
  'turbo',
  'run',
  'build',
  '--filter=@repo/api...',
  '--filter=@repo/worker^...',
  '--filter=@repo/web^...',
  '--filter=@repo/admin^...',
]);

log(`Starting the API on ${apiUrl}`);
start('api', 'node', ['--import', './tools/esm-register.mjs', 'dist/main.js'], {
  cwd: join(root, 'apps/api'),
});
await waitForHealth();

log('Seeding demo accounts and courses');
run('pnpm', ['exec', 'tsx', 'scripts/demo-seed.ts'], {
  cwd: join(root, 'apps/api'),
  env: { ...env, DEMO_API_URL: apiUrl },
});

const webEnv = { ...env, API_PROXY_TARGET: apiUrl, VITE_DEFAULT_ORG_ID: DEMO_ORG_ID };
// The outbox relay, the search indexer (the catalog stays empty without it) and notification delivery.
for (const mode of ['worker', 'search-indexer', 'notifications']) {
  start(mode, 'pnpm', ['--filter', '@repo/worker', 'start'], {
    env: { ...env, WORKER_MODE: mode },
  });
}
start('web', 'pnpm', ['--filter', '@repo/web', 'dev', '--strictPort'], { env: webEnv });
start('admin', 'pnpm', ['--filter', '@repo/admin', 'dev', '--strictPort'], { env: webEnv });

setTimeout(() => {
  process.stdout.write(`
\x1b[1mFemto LMS demo is running\x1b[0m

  Learner app   http://localhost:5173   learner@demo.femto.test
  Admin console http://localhost:5174   admin@demo.femto.test
  API docs      ${apiUrl}/docs

  Every demo account uses the password femtodemo2026 (local demo only).
  The organization field is pre-filled with the demo organization.
  Ctrl-C stops the apps; \`docker compose down\` stops Postgres and Redis.
`);
}, 4000);
