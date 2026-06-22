import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Worker } from 'node:worker_threads';

import { EgressDeniedError, QuotaExceededError } from '@repo/novaflow-shared-kernel';

/**
 * 060 T012 — the worker-isolated sandbox host (Constitution Art. VII; plan Complexity Tracking).
 *
 * This is the deliberate deviation the plan flags: the in-process {@link ./runner | WorkflowRunner}
 * cannot preempt a *synchronous* CPU runaway (a `while (true) {}` blocks the event loop, so a
 * Promise.race timeout can never fire). Because 060 is the first epic to host THIRD-PARTY code
 * (connectors, marketplace packages) and untrusted templating (webhooks), that blast radius is
 * unacceptable: a hostile package could starve the API event loop (SC-015 failure, Art. VII
 * violation). `WorkerSandboxHost` runs sandboxed code on a `worker_threads` host OFF the API event
 * loop, so a synchronous runaway is killed by `worker.terminate()` on a host-thread timer while the
 * API stays responsive.
 *
 * Egress is enforced on the HOST side, not inside the worker: the worker has no network primitives
 * (no `fetch`, no `node:http`) and must ask the host to make a call via the message channel; the host
 * checks the deny-by-default {@link EgressPolicy} + does SSRF refusal AFTER DNS resolution before any
 * call leaves. Declared egress is therefore a CEILING the host enforces — the sandbox cannot widen it.
 *
 * "Ports before runtimes" (constitution): this is the worker adapter behind the {@link SandboxHost}
 * port; a heavier isolate (isolate-vm / Deno) can swap in later without changing connector/webhook/
 * marketplace callers.
 */

/** Deny-by-default egress: only hosts listed here may be reached (re-exported shape from runner). */
export interface EgressPolicy {
  allowedDomains: readonly string[];
}

/** Hard quotas a sandboxed run may not exceed (Art. VII). */
export interface SandboxQuotas {
  /** Wall-clock budget in ms; a runaway past this is terminated. */
  wallClockMs: number;
  /** Max external (egress) calls per run. */
  maxExternalCalls: number;
  /** Optional worker heap cap in MB (best-effort via resourceLimits). */
  maxOldGenerationSizeMb?: number;
}

export interface SandboxRunResult {
  /** JSON-serializable output the sandboxed code returned. */
  output?: unknown;
  /** Structured run log entries. */
  logs: string[];
  externalCalls: number;
  durationMs: number;
  status: 'ok' | 'quarantined' | 'error';
  error?: string;
  /** True when the run breached a quota (wall-clock / external-call) and was killed. */
  quarantined: boolean;
}

/** What the host injects into the sandboxed run: a quota-bound, egress-checked fetcher + logging. */
export interface SandboxContext {
  /** Make an external call; throws EgressDenied for a blocked host, QuotaExceeded over the call cap. */
  fetchExternal(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; body: string }>;
  log(message: string): void;
}

/** The host-side fetcher the host uses to actually perform an allowed call (injectable for tests). */
export type HostFetcher = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ status: number; body: string }>;

/**
 * The sandbox-host PORT (Art. X). Connectors, the webhook transport, and marketplace package
 * execution all depend on THIS, not on `worker_threads` directly.
 */
export interface SandboxHost {
  /**
   * Run `code` (a function body string that receives `ctx` and returns a value) under the quotas +
   * egress policy. `input` is JSON-cloned into the worker. The promise NEVER rejects on a sandbox
   * fault — a runaway/quota breach/error is reported in the result so a hostile run cannot crash the
   * caller.
   */
  run(args: {
    code: string;
    input?: unknown;
    quotas: SandboxQuotas;
    egress: EgressPolicy;
  }): Promise<SandboxRunResult>;
}

const PRIVATE_V4 = [
  /^127\./, // loopback
  /^10\./, // private
  /^192\.168\./, // private
  /^169\.254\./, // link-local
  /^0\./, // this-network
];

function isPrivateIPv4(ip: string): boolean {
  if (PRIVATE_V4.some((re) => re.test(ip))) return true;
  // 172.16.0.0 – 172.31.255.255
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

/**
 * Extract an embedded IPv4 address from an IPv6 form that actually routes to v4: IPv4-mapped
 * (`::ffff:a.b.c.d` and its hex form `::ffff:7f00:1`), IPv4-compatible (`::a.b.c.d`), and the NAT64
 * well-known prefix (`64:ff9b::a.b.c.d`, RFC 6052). node's `isIP()` calls all of these family 6, so
 * without this unwrapping an attacker can smuggle a private/loopback v4 (`::ffff:127.0.0.1`,
 * `::ffff:169.254.169.254`) past an IPv6-only private check (SSRF, FR-023/SC-007).
 */
function embeddedIPv4(ip: string): string | undefined {
  const lower = ip.toLowerCase();
  // Dotted-quad already present in the textual form (e.g. ::ffff:127.0.0.1, 64:ff9b::169.254.169.254).
  const dotted = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(lower);
  const dottedV4 = dotted?.[1];
  if (dottedV4 && isIP(dottedV4) === 4) {
    const prefix = lower.slice(0, lower.length - dottedV4.length);
    if (/^(::ffff:|::|64:ff9b::)/.test(prefix)) return dottedV4;
  }
  // Hex-encoded mapped/NAT64 form: ::ffff:7f00:1  or  64:ff9b::7f00:1  →  the last two 16-bit groups
  // are the 32-bit v4 address.
  const hexMatch = /^(::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hexMatch?.[2] && hexMatch[3]) {
    const hi = parseInt(hexMatch[2], 16);
    const lo = parseInt(hexMatch[3], 16);
    const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    if (isIP(v4) === 4) return v4;
  }
  return undefined;
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  // An IPv4-mapped / IPv4-compatible / NAT64 address routes to its embedded v4 — judge it as v4.
  const v4 = embeddedIPv4(lower);
  if (v4) return isPrivateIPv4(v4);
  return (
    lower === '::1' || // loopback
    lower === '::' || // unspecified
    lower.startsWith('fc') || // unique-local fc00::/7
    lower.startsWith('fd') ||
    lower.startsWith('fe8') || // link-local fe80::/10 (fe80–febf)
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb')
  );
}

/** True when a resolved address is private/loopback/link-local/internal (v4 or any v6 form of v4). */
function isPrivateAddress(addr: string): boolean {
  return isIP(addr) === 6 ? isPrivateIPv6(addr) : isPrivateIPv4(addr);
}

/**
 * Refuse a destination that resolves to a private/loopback/link-local address (SSRF, FR-023). The
 * check happens AFTER DNS resolution so a hostname pointing at `127.0.0.1` is caught, not just a
 * literal-IP URL.
 *
 * Returns the SET of validated addresses (the literal host if it was already an IP, else every
 * resolved record). Callers PIN the connection to one of these addresses rather than re-resolving the
 * hostname, which closes the DNS-rebinding hole (a name that answers public on this lookup and
 * loopback on the subsequent connect can no longer reach the internal target). Throws
 * {@link EgressDeniedError} for a non-allow-listed host, an unresolvable host, or any private resolved
 * address.
 */
export async function assertEgressAllowed(
  url: string,
  egress: EgressPolicy,
  resolver: (host: string) => Promise<string[]> = defaultResolver,
): Promise<string[]> {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new EgressDeniedError(`invalid egress URL: ${url}`, { url });
  }
  // URL hostnames for IPv6 literals are bracketed ([::1]); strip the brackets before classifying.
  const bareHost = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (!egress.allowedDomains.includes(bareHost) && !egress.allowedDomains.includes(host)) {
    throw new EgressDeniedError(`egress not allowed for host: ${bareHost}`, { host: bareHost });
  }
  // SSRF: the literal host may be an IP, or DNS may resolve a name to a private address.
  const literal = isIP(bareHost);
  const addrs = literal ? [bareHost] : await resolver(bareHost);
  if (addrs.length === 0) {
    throw new EgressDeniedError(`egress refused: ${bareHost} did not resolve`, { host: bareHost });
  }
  for (const addr of addrs) {
    if (isPrivateAddress(addr)) {
      throw new EgressDeniedError(`egress refused: ${bareHost} resolves to a private/loopback address`, {
        host: bareHost,
        addr,
      });
    }
  }
  return addrs;
}

/**
 * Rewrite `url` so the network connection targets a specific, already-validated IP address (pinning),
 * returning the rewritten URL plus the original hostname to send as the Host header. If the URL host
 * was already a literal IP, no rewrite is needed (no DNS happens) and `hostHeader` is undefined.
 */
function pinToAddress(url: string, validated: readonly string[]): { url: string; hostHeader?: string } {
  const u = new URL(url);
  const bareHost = u.hostname.startsWith('[') && u.hostname.endsWith(']') ? u.hostname.slice(1, -1) : u.hostname;
  if (isIP(bareHost)) return { url };
  const pin = validated[0];
  if (!pin) return { url };
  const originalHost = u.host; // hostname[:port] — what the receiver expects as Host.
  u.hostname = isIP(pin) === 6 ? `[${pin}]` : pin;
  return { url: u.toString(), hostHeader: originalHost };
}

async function defaultResolver(host: string): Promise<string[]> {
  const records = await lookup(host, { all: true });
  return records.map((r) => r.address);
}

const DEFAULT_FETCHER: HostFetcher = async (url, init) => {
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    ...(init?.headers ? { headers: init.headers } : {}),
    ...(init?.body !== undefined ? { body: init.body } : {}),
  });
  return { status: res.status, body: await res.text() };
};

export interface WorkerSandboxHostDeps {
  /** Host-side fetcher used for ALLOWED calls (tests inject a fake). */
  fetcher?: HostFetcher;
  /** DNS resolver (tests inject to exercise SSRF refusal deterministically). */
  resolver?: (host: string) => Promise<string[]>;
}

/**
 * The worker bootstrap, supplied inline via `new Worker(src, { eval: true })`. Inlining (rather than a
 * `./sandbox-worker.js` file path) means the host works identically when the suite runs against `src`
 * (Vitest) and when it runs from `dist` (prod) — no path resolution that differs between the two.
 *
 * The worker has NO network primitives of its own: the injected `ctx.fetchExternal` round-trips every
 * call to the HOST over the message channel, where deny-by-default egress + SSRF refusal are enforced
 * before any call leaves. A synchronous CPU runaway in the sandboxed body is killed by the host's
 * `worker.terminate()` (SC-015) without blocking the API event loop.
 */
const WORKER_SRC = `
const { parentPort, workerData } = require('node:worker_threads');
const port = parentPort;
const { code, input } = workerData;
let nextId = 0;
const pending = new Map();
port.on('message', (msg) => {
  if (msg && msg.type === 'fetch-result') {
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.ok && msg.result) entry.resolve(msg.result);
    else entry.reject(new Error(msg.error || 'fetch failed'));
  }
});
const ctx = {
  fetchExternal(url, init) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      port.postMessage({ type: 'fetch', id, url, init });
    });
  },
  log(message) { port.postMessage({ type: 'log', message: String(message) }); },
};
(async () => {
  try {
    const fn = new Function('ctx', 'input', '"use strict"; return (async () => { ' + code + ' })();');
    const output = await fn(ctx, input);
    port.postMessage({ type: 'done', output });
  } catch (err) {
    port.postMessage({ type: 'error', error: err && err.message ? err.message : String(err) });
  }
})();
`;

interface WorkerMessage {
  type: 'log' | 'fetch' | 'done' | 'error';
  message?: string;
  id?: number;
  url?: string;
  init?: { method?: string; headers?: Record<string, string>; body?: string };
  output?: unknown;
  error?: string;
}

/**
 * Worker-thread {@link SandboxHost}. Each `run` spawns a fresh worker (per-run isolation: no shared
 * state across runs, Art. II/VII), arms a host-thread kill timer for the wall-clock quota, and
 * services egress requests over the message channel with deny-by-default + SSRF enforcement.
 */
export class WorkerSandboxHost implements SandboxHost {
  private readonly fetcher: HostFetcher;
  private readonly resolver: (host: string) => Promise<string[]>;

  constructor(deps: WorkerSandboxHostDeps = {}) {
    this.fetcher = deps.fetcher ?? DEFAULT_FETCHER;
    this.resolver = deps.resolver ?? defaultResolver;
  }

  run(args: { code: string; input?: unknown; quotas: SandboxQuotas; egress: EgressPolicy }): Promise<SandboxRunResult> {
    const { code, input, quotas, egress } = args;
    const logs: string[] = [];
    let externalCalls = 0;
    const start = Date.now();

    return new Promise<SandboxRunResult>((resolve) => {
      let settled = false;
      const worker = new Worker(WORKER_SRC, {
        eval: true,
        workerData: { code, input },
        resourceLimits: quotas.maxOldGenerationSizeMb
          ? { maxOldGenerationSizeMb: quotas.maxOldGenerationSizeMb }
          : undefined,
      });

      const finish = (r: Omit<SandboxRunResult, 'logs' | 'externalCalls' | 'durationMs'>): void => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        void worker.terminate();
        resolve({ ...r, logs, externalCalls, durationMs: Date.now() - start });
      };

      // Host-thread kill timer: a SYNCHRONOUS runaway inside the worker cannot stop this from firing,
      // because it runs on the host event loop, not the worker's. This is the SC-015 guarantee.
      const killTimer = setTimeout(() => {
        finish({ status: 'quarantined', quarantined: true, error: 'wall-clock limit exceeded' });
      }, quotas.wallClockMs);
      killTimer.unref?.();

      worker.on('message', (msg: WorkerMessage) => {
        if (msg.type === 'log') {
          logs.push(msg.message ?? '');
        } else if (msg.type === 'fetch') {
          void this.handleFetch(worker, msg, quotas, egress, () => externalCalls, (n) => {
            externalCalls = n;
          });
        } else if (msg.type === 'done') {
          finish({ status: 'ok', quarantined: false, output: msg.output });
        } else if (msg.type === 'error') {
          finish({ status: 'error', quarantined: false, error: msg.error });
        }
      });

      worker.on('error', (err) => {
        finish({ status: 'error', quarantined: false, error: err.message });
      });
      worker.on('exit', (code2) => {
        if (!settled) {
          finish({ status: 'error', quarantined: false, error: `worker exited (${code2})` });
        }
      });
    });
  }

  private async handleFetch(
    worker: Worker,
    msg: WorkerMessage,
    quotas: SandboxQuotas,
    egress: EgressPolicy,
    getCalls: () => number,
    setCalls: (n: number) => void,
  ): Promise<void> {
    const id = msg.id;
    try {
      if (getCalls() >= quotas.maxExternalCalls) {
        throw new QuotaExceededError(`external call quota exceeded (max ${quotas.maxExternalCalls})`);
      }
      const requestedUrl = msg.url ?? '';
      const validated = await assertEgressAllowed(requestedUrl, egress, this.resolver);
      // DNS-rebinding defense: PIN the connection to a validated address instead of letting the
      // fetcher re-resolve the hostname (a name that answered public during validation could answer
      // loopback on the connect). We rewrite the URL host to the already-vetted IP and carry the
      // original hostname as the Host header so virtual-hosted endpoints still route correctly.
      const { url: pinnedUrl, hostHeader } = pinToAddress(requestedUrl, validated);
      const init = hostHeader
        ? { ...msg.init, headers: { ...(msg.init?.headers ?? {}), host: hostHeader } }
        : msg.init;
      setCalls(getCalls() + 1);
      const res = await this.fetcher(pinnedUrl, init);
      worker.postMessage({ type: 'fetch-result', id, ok: true, result: res });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      worker.postMessage({ type: 'fetch-result', id, ok: false, error: message });
    }
  }
}
