import type { Role } from '@novaflow/permissions';

/**
 * The validated identity an IdP assertion resolves to (057, FR-002). Framework-agnostic: produced by a
 * {@link IdpValidator} after every signature/issuer/audience/expiry/replay check passes, consumed by
 * the {@link SsoCredentialResolver}. It carries NO role — the role is read from `workspace_members`
 * downstream (FR-004), never from `claims`.
 */
export interface ValidatedIdentity {
  /** The IdP's issuer / entity id (matched against the connection config). */
  issuer: string;
  /** The IdP subject (NameID / `sub`) — the stable external user id. */
  subject: string;
  /** A unique id for THIS assertion/token, used for replay defence (assertion id / `jti`). */
  assertionId: string;
  /** Email claim (used for JIT account linking when enabled). */
  email?: string;
  /** When the assertion stops being valid (epoch ms) — drives the replay-store TTL. */
  expiresAt: number;
  /** Raw claims (informational only; NEVER a source of role/authority, Art. III). */
  claims: Record<string, unknown>;
}

/**
 * Port (Art. X, "ports before runtimes"): validate a presented IdP assertion. The SAML and OIDC
 * adapters implement this with `node:crypto` (RSA signature verify) so no heavy native IdP dependency
 * is pulled in; a production deployment may swap a richer runtime behind the same port without any route
 * change. A validator MUST throw a typed {@link SsoError} on any failure and NEVER return an invalid
 * identity (so a forged/expired/wrong-audience assertion can never mint a session).
 */
export interface IdpValidator {
  validate(assertion: string): ValidatedIdentity;
}

/**
 * Port: the replay defence store (FR-002). `seen` returns true the FIRST time an assertion id is
 * recorded and false on every subsequent call within the TTL — so a replayed assertion mints no second
 * session. The pg adapter lives in the sync-server; a tests use an in-memory fake.
 */
export interface ReplayStore {
  /** Record the assertion id; return true if newly recorded (accept), false if already seen (reject). */
  record(connectionId: string, assertionId: string, expiresAt: number): Promise<boolean>;
}

/**
 * Port: how the resolver reads federation state + membership. Kept abstract so the domain has no `pg`
 * dependency (Art. X). The sync-server wires the concrete pg adapter.
 */
export interface SsoDirectory {
  /** Resolve the account id linked to (issuer, subject) in a workspace, or null when unlinked. */
  findAccount(workspaceId: string, issuer: string, subject: string): Promise<string | null>;
  /** The stored `workspace_members` role for an account, or null when there is no membership. */
  membershipRole(workspaceId: string, accountId: string): Promise<Role | null>;
  /** JIT: create-or-link an account by email + link the federated identity, returning the account id. */
  provision(input: {
    workspaceId: string;
    connectionId: string;
    issuer: string;
    subject: string;
    email: string;
    defaultRole: Role;
  }): Promise<string>;
}
