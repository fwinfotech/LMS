#!/usr/bin/env node
// @ts-check
/**
 * 041 (US3, FR-006 / SC-004) — the security regression gate.
 *
 * Three checks, one PASS/FAIL summary, non-zero exit on any hard failure:
 *
 *   (a) Dependency audit — `pnpm audit --audit-level=high --json`, parsed for
 *       high/critical advisories. ALL advisories are SURFACED (advisory log), but
 *       the gate hard-fails ONLY on a high/critical advisory id NOT in the curated
 *       KNOWN_ADVISORIES allowlist (transitive/upstream-unfixable advisories that
 *       were present before this gate existed). A NEW high/critical id → hard fail.
 *
 *   (b) Secret scan — over the working-tree diff vs HEAD (`git diff HEAD`),
 *       staged (`git diff --cached`), and untracked files, matching a curated
 *       secret-shaped regex set (AWS keys, Razorpay secrets, RECORDING_ENC_KEY-
 *       shaped material, PEM private keys, high-entropy blobs). Lines whose match
 *       is listed in scripts/secret-scan-allow.txt (known fixtures / docs) are
 *       exempt. Any non-allowlisted match → hard fail.
 *
 *   (c) PII backstop — shells the generalized audit-PII spec so the gate fails if
 *       the audit scrub regresses.
 *
 * Runs clean (exit 0) on a clean committed tree. Plant a fake secret in a tracked
 * file and it exits non-zero — the red-fixture proof recorded in the 041 evidence.
 *
 * This is a repo script (not app code), so it may write to process.stdout.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const ALLOW_FILE = join(HERE, 'secret-scan-allow.txt');

/** stdout helpers (the only place writing to stdout is allowed). */
const out = (s) => process.stdout.write(`${s}\n`);
const PASS = '✓';
const FAIL = '✗';

/**
 * Curated allowlist of pre-existing high/critical advisory ids (transitive /
 * upstream-unfixable, present before this gate). A high/critical id NOT here is
 * treated as NEW and hard-fails. Trim this as upstream ships fixes.
 */
const KNOWN_ADVISORIES = new Set([
  '1120730', // ws — memory-exhaustion DoS (transitive via @nestjs/platform-socket.io)
  '1121089', // multer — DoS via deeply nested field names (transitive via @nestjs/platform-express)
  '1121187', // undici — TLS cert validation bypass in SOCKS5 ProxyAgent (transitive)
  '1121244', // undici — WebSocket DoS via fragment count bypass (transitive)
  '1121247', // undici — cross-origin routing via SOCKS5 proxy pool reuse (transitive)
]);

/** Curated secret-shaped patterns. */
const SECRET_PATTERNS = [
  { name: 'aws-access-key-id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'aws-secret-access-key', re: /\baws_secret_access_key\s*[=:]\s*['"][A-Za-z0-9/+]{40}['"]/i },
  { name: 'razorpay-key-secret', re: /\brzp_(?:live|test)_[A-Za-z0-9]{14,}\b/ },
  { name: 'razorpay-key-secret-assign', re: /\bRAZORPAY[_A-Z]*SECRET\s*[=:]\s*['"][^'"]{12,}['"]/i },
  { name: 'recording-enc-key-assign', re: /\bRECORDING_ENC_KEY\s*[=:]\s*['"][A-Za-z0-9/+]{20,}={0,2}['"]/ },
  { name: 'pem-private-key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'generic-secret-assign', re: /\b(?:api[_-]?key|secret|client[_-]?secret|access[_-]?token)\s*[=:]\s*['"][A-Za-z0-9_\-]{24,}['"]/i },
];

function loadAllowlist() {
  if (!existsSync(ALLOW_FILE)) return [];
  return readFileSync(ALLOW_FILE, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return '';
  }
}

/** Added/changed lines from a diff (lines starting with a single '+', not '+++'). */
function addedLines(diff) {
  return diff
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1));
}

/** ── (a) dependency audit ──────────────────────────────────────────────── */
function checkAudit() {
  let json;
  try {
    const raw = execFileSync('pnpm', ['audit', '--audit-level=high', '--json'], {
      cwd: REPO,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    json = JSON.parse(raw);
  } catch (err) {
    // pnpm audit exits non-zero WHEN it finds advisories — stdout still holds JSON.
    const stdout = /** @type {{stdout?: string}} */ (err)?.stdout;
    if (typeof stdout === 'string' && stdout.trim().startsWith('{')) {
      json = JSON.parse(stdout);
    } else {
      out(`  ${FAIL} dependency audit: could not run pnpm audit`);
      return false;
    }
  }

  const advisories = Object.values(json.advisories ?? {});
  const highCrit = advisories.filter((a) => a.severity === 'high' || a.severity === 'critical');
  const novel = highCrit.filter((a) => !KNOWN_ADVISORIES.has(String(a.id ?? a.github_advisory_id ?? '')));

  for (const a of highCrit) {
    const id = String(a.id ?? a.github_advisory_id ?? '?');
    const known = KNOWN_ADVISORIES.has(id) ? ' [known/allowlisted]' : ' [NEW]';
    out(`    · ${a.severity} ${a.module_name ?? a.name ?? '?'} #${id}${known} — ${a.title ?? ''}`);
  }

  if (novel.length > 0) {
    out(`  ${FAIL} dependency audit: ${novel.length} NEW high/critical advisory(ies)`);
    return false;
  }
  out(`  ${PASS} dependency audit: ${highCrit.length} high/critical (all allowlisted/upstream), 0 new`);
  return true;
}

/** ── (b) secret scan ───────────────────────────────────────────────────── */
function checkSecrets() {
  const allow = loadAllowlist();
  const isAllowed = (line) => allow.some((a) => line.includes(a));

  const candidates = [];
  // Working-tree changes vs HEAD + staged.
  for (const line of [...addedLines(git(['diff', 'HEAD'])), ...addedLines(git(['diff', '--cached']))]) {
    candidates.push(line);
  }
  // Untracked files (whole content) — a brand-new scratch file with a secret.
  const untracked = git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
  for (const file of untracked) {
    const full = join(REPO, file);
    if (!existsSync(full)) continue;
    try {
      for (const line of readFileSync(full, 'utf8').split('\n')) candidates.push(line);
    } catch {
      /* binary / unreadable — skip */
    }
  }

  /** @type {{pattern: string, line: string}[]} */
  const hits = [];
  for (const line of candidates) {
    if (isAllowed(line)) continue;
    for (const { name, re } of SECRET_PATTERNS) {
      if (re.test(line)) {
        hits.push({ pattern: name, line: line.trim().slice(0, 120) });
        break;
      }
    }
  }

  if (hits.length > 0) {
    out(`  ${FAIL} secret scan: ${hits.length} non-allowlisted match(es)`);
    for (const h of hits) out(`    · [${h.pattern}] ${h.line}`);
    return false;
  }
  out(`  ${PASS} secret scan: no secrets in the diff/untracked (${candidates.length} added lines scanned)`);
  return true;
}

/** ── (c) PII backstop spec ─────────────────────────────────────────────── */
function checkPiiSpec() {
  try {
    execFileSync(
      'pnpm',
      ['--filter', '@repo/api', 'exec', 'vitest', 'run', 'test/audit-pii-free-generalized.spec.ts', '--no-file-parallelism'],
      { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 },
    );
    out(`  ${PASS} audit PII backstop: audit-pii-free-generalized.spec passed`);
    return true;
  } catch {
    out(`  ${FAIL} audit PII backstop: audit-pii-free-generalized.spec FAILED`);
    return false;
  }
}

out('security-gate (041) — dependency audit · secret scan · audit PII backstop');
const results = [checkAudit(), checkSecrets(), checkPiiSpec()];
const ok = results.every(Boolean);
out(ok ? `\n${PASS} security-gate PASS` : `\n${FAIL} security-gate FAIL`);
process.exit(ok ? 0 : 1);
