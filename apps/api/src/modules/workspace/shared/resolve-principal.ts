import {
  parseApiKey,
  resolveApiKeyPrincipal,
  type ResolvedPrincipal,
  resolveSessionPrincipal,
  type SessionStore,
  verifyKey,
} from '@repo/auth';
import type { Pool } from '@repo/novaflow-database';
import { type Action, isRole, type MembershipRepository, type Role } from '@repo/permissions';
type HeaderRequest = { headers: Record<string, string | string[] | undefined> };

import { verifyLmsAccessToken } from '../../identity/lms-access-token';
import type { Principal } from './principal';

/**
 * The single principal-resolution seam (FR-006/FR-007, Art. X). Replaces the old `x-*` header hook.
 * A request resolves a principal from EXACTLY one credential path:
 *
 *  1. API key — `Authorization: Bearer <nfk_...>` (the plaintext key). The key node carries its own
 *     workspace + role + scopes; the resolved ability is `role ∩ scopes` (FR-015/FR-016).
 *  2. Session — `Authorization: Bearer <token>` or the `nf_session` cookie. The active workspace is
 *     read from `x-workspace-id` (a selector, NOT identity); the role is looked up live from
 *     `workspace_members` (FR-009/FR-010/FR-011). No membership ⇒ no principal.
 *  3. Dev headers — `x-account-id`/`x-workspace-id`/`x-role`. Honored ONLY when `devHeaders` is on
 *     (dev/test). Production config ignores them entirely (INV-HEADER-NO-PRINCIPAL).
 *
 * No request input can raise the resolved role above the stored membership / key role.
 */
/**
 * 057 (FR-003, Art. X): the additive SSO credential-resolution seam. SSO sign-in completes at the
 * `/v1/auth/sso/*` callback by validating the IdP assertion and minting a STANDARD session (the same
 * `sessions` store as a password login), so an SSO request resolves through the existing session path
 * above — there is NO parallel auth path in route handlers. This optional hook is the named swap point
 * the plan calls for: a deployment MAY register a resolver that turns a presented SSO credential into a
 * `Principal` directly; when absent (the default), SSO relies purely on the session it minted. Either
 * way the resolved role is the membership role, never an IdP claim.
 */
export type SsoCredentialResolver = (req: HeaderRequest, deps: ResolvePrincipalDeps) => Promise<Principal | null>;

export interface ResolvePrincipalDeps {
  pool: Pool;
  sessions: SessionStore;
  memberships: MembershipRepository;
  /** When true, the legacy `x-*` dev headers resolve a principal. Off in production. */
  devHeaders: boolean;
  /** Hook to record (sampled) API-key usage; optional. */
  onKeyUse?: (key: { nodeId: string; workspaceId: string; accountId: string }) => void;
  /** 057: optional SSO credential resolver tried after the session path (additive, never a route change). */
  ssoResolver?: SsoCredentialResolver;
}

interface ApiKeyNodeRow {
  id: string;
  workspace_id: string;
  properties: {
    prefix?: string;
    digest?: string;
    role?: string;
    scopes?: string[];
    revoked?: boolean;
    accountId?: string;
  };
}

const toPrincipal = (r: ResolvedPrincipal): Principal => ({
  accountId: r.accountId,
  workspaceId: r.workspaceId,
  role: r.role,
  ...(r.scopes ? { scopes: r.scopes } : {}),
  kind: r.kind,
});

function readBearer(req: HeaderRequest): string | null {
  const auth = req.headers['authorization'];
  if (!auth) return null;
  const value = Array.isArray(auth) ? auth[0]! : auth;
  const m = /^Bearer\s+(.+)$/i.exec(value.trim());
  return m ? m[1]!.trim() : null;
}

function readSessionCookie(req: HeaderRequest): string | null {
  const cookie = req.headers['cookie'];
  if (!cookie) return null;
  const raw = Array.isArray(cookie) ? cookie[0]! : cookie;
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === 'nf_session') return decodeURIComponent(v.join('='));
  }
  return null;
}

function readWorkspaceSelector(req: HeaderRequest): string | null {
  const h = req.headers['x-workspace-id'];
  if (h) return Array.isArray(h) ? h[0]! : String(h);
  return null;
}

/**
 * Resolve an API-key principal from the presented plaintext key, or null when the key is malformed,
 * unknown, or revoked (all indistinguishable to the caller — uniform 401 at the route, FR-018).
 */
async function resolveApiKey(plaintext: string, deps: ResolvePrincipalDeps): Promise<Principal | null> {
  const parsed = parseApiKey(plaintext);
  if (!parsed) return null;
  // Indexed lookup by prefix (GIN on properties); prefix is public, the secret is verified next.
  const { rows } = await deps.pool.query<ApiKeyNodeRow>(
    `SELECT id, workspace_id, properties FROM nodes
     WHERE type = 'ApiKey' AND deleted IS NULL AND properties->>'prefix' = $1
     LIMIT 1`,
    [parsed.prefix],
  );
  const row = rows[0];
  if (!row) return null;
  const props = row.properties ?? {};
  if (props.revoked) return null;
  if (!props.digest || !verifyKey(parsed.secret, props.digest)) return null;
  const role: Role = props.role && isRole(props.role) ? props.role : 'guest';
  const scopes = (props.scopes ?? []) as Action[];
  deps.onKeyUse?.({ nodeId: row.id, workspaceId: row.workspace_id, accountId: props.accountId ?? row.id });
  return toPrincipal(
    resolveApiKeyPrincipal({
      accountId: props.accountId ?? row.id,
      workspaceId: row.workspace_id,
      role,
      scopes,
    }),
  );
}

async function resolveSession(token: string, req: HeaderRequest, deps: ResolvePrincipalDeps): Promise<Principal | null> {
  const session = await deps.sessions.verify(token);
  if (!session) return null;
  const workspaceId = readWorkspaceSelector(req);
  if (!workspaceId) return null; // a session without an active workspace selector resolves no principal
  const resolved = await resolveSessionPrincipal(session.accountId, workspaceId, deps.memberships);
  return resolved ? toPrincipal(resolved) : null;
}

/**
 * 075 LMS unified-login bridge: an LMS access token + a `workspace` identity link (071-073) + a workspace
 * membership resolves a workspace principal. The role is the MEMBERSHIP role only — the LMS token's role
 * is never read (no cross-product escalation). No link, or no membership in the selected workspace,
 * resolves no principal (uniform 401). Additive: a workspace session bearer fails LMS verification and is
 * already handled by the session path above.
 */
async function resolveLmsToken(token: string, req: HeaderRequest, deps: ResolvePrincipalDeps): Promise<Principal | null> {
  const lms = verifyLmsAccessToken(token);
  if (!lms) return null;
  const { rows } = await deps.pool.query<{ provider_account_id: string }>(
    `SELECT provider_account_id FROM public.product_account_link
     WHERE account_id = $1 AND tenant_id = $2 AND provider = 'workspace' LIMIT 1`,
    [lms.accountId, lms.tenantId],
  );
  const workspaceAccountId = rows[0]?.provider_account_id;
  if (!workspaceAccountId) return null; // the LMS account isn't linked to a NovaFlow account
  const workspaceId = readWorkspaceSelector(req);
  if (!workspaceId) return null;
  const resolved = await resolveSessionPrincipal(workspaceAccountId, workspaceId, deps.memberships);
  return resolved ? toPrincipal(resolved) : null; // role from workspace_members, never the LMS token
}

function resolveDevHeader(req: HeaderRequest): Principal | null {
  const account = req.headers['x-account-id'];
  const workspace = req.headers['x-workspace-id'];
  const role = req.headers['x-role'];
  if (!account || !workspace) return null;
  const roleStr = role ? String(role) : 'member';
  return {
    accountId: String(account),
    workspaceId: String(workspace),
    role: isRole(roleStr) ? roleStr : 'member',
    kind: 'dev-header',
  };
}

/** Resolve the principal for a request, trying each credential path in order. */
export async function resolvePrincipal(
  req: HeaderRequest,
  deps: ResolvePrincipalDeps,
): Promise<Principal | null> {
  const bearer = readBearer(req);

  // API-key path: the plaintext key carries the `nfk_` prefix.
  if (bearer && parseApiKey(bearer)) {
    return resolveApiKey(bearer, deps);
  }

  // Native human-auth fallback (session + SSO) — gated by the 075 cutover flag (default ON). When
  // AUTH_WORKSPACE_NATIVE_FALLBACK=0 these are RETIRED and only the LMS bridge below resolves a human
  // principal. The nfk_ api-key path above (machine credential) is intentionally OUTSIDE this gate.
  if (workspaceNativeFallbackEnabled()) {
    // Session path: bearer token or session cookie. SSO sign-in mints a standard session here, so an
    // SSO-authenticated request resolves through THIS path — no parallel auth path in routes (FR-003).
    const sessionToken = bearer ?? readSessionCookie(req);
    if (sessionToken) {
      const principal = await resolveSession(sessionToken, req, deps);
      if (principal) return principal;
    }

    // 057: optional additive SSO credential resolver (the named swap point). Role from membership only.
    if (deps.ssoResolver) {
      const principal = await deps.ssoResolver(req, deps);
      if (principal) return principal;
    }
  }

  // 075: LMS unified-login bridge. A valid LMS access token + a workspace link + membership resolves a
  // workspace principal (membership role only). Additive — a workspace session bearer fails LMS verify
  // and was already handled by the session path; a non-LMS/expired token simply yields no principal here.
  if (bearer) {
    const principal = await resolveLmsToken(bearer, req, deps);
    if (principal) return principal;
  }

  // Dev-header fallback (transition only).
  if (deps.devHeaders) {
    return resolveDevHeader(req);
  }

  return null;
}

/** Whether the dev-header path should be active for this process (default: not in production). */
export function devHeadersEnabled(): boolean {
  if (process.env.AUTH_DEV_HEADERS === '1') return true;
  if (process.env.AUTH_DEV_HEADERS === '0') return false;
  return process.env.NODE_ENV !== 'production';
}

/**
 * 075/095 cutover switch — whether the native (session/SSO) HUMAN-auth fallback is active for the workspace
 * surface. 095 flipped the DEFAULT: OFF in production (the LMS token is the only human auth — the cutover)
 * but ON in dev/test (so the suite + local dev keep working), mirroring `devHeadersEnabled()`. Explicit
 * `AUTH_WORKSPACE_NATIVE_FALLBACK=1` forces it ON (the reversible escape hatch — e.g. before frontends are
 * folded); `=0` forces it OFF anywhere. Scope: gates ONLY the native session + SSO resolver — NOT the
 * `nfk_` api-key (a machine credential), SCIM (a separate guard), or dev-headers. See AUTH-CUTOVER-RUNBOOK.md.
 */
export function workspaceNativeFallbackEnabled(): boolean {
  if (process.env.AUTH_WORKSPACE_NATIVE_FALLBACK === '1') return true;
  if (process.env.AUTH_WORKSPACE_NATIVE_FALLBACK === '0') return false;
  return process.env.NODE_ENV !== 'production';
}
