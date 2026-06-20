import { AggregateRoot, type DomainEvent } from '@repo/shared-kernel';

import { ProviderNotFoundError } from './errors';
import type { JitMode } from './sign-in-policy';

export type ProviderKind = 'oidc' | 'saml';
export type MatchClaim = 'email' | 'subject';

export interface IdentityProviderConfigSnapshot {
  id: string;
  tenantId: string;
  kind: ProviderKind;
  displayName: string;
  enabled: boolean;
  /** The sealed config blob (OIDC issuer/clientId/secret/scopes, or SAML entityId/SSO URL/cert/SP key). */
  configCiphertext: Buffer;
  matchClaim: MatchClaim;
  jitMode: JitMode;
  jitEmailDomains: string[];
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

/**
 * One organization's federated sign-in source (040 FR-001/002). The aggregate holds the lifecycle rules
 * (enable/disable, matching/JIT mutation, the enabled guard); the ENCRYPTED config blob is opaque to the
 * domain — it is sealed by the SecretBoxPort before construction and never reflected back (FR-017). Every
 * instance is tenant-scoped; there is no cross-tenant path.
 */
export class IdentityProviderConfig extends AggregateRoot<string> {
  private constructor(private s: IdentityProviderConfigSnapshot) {
    super(s.id);
  }

  static configure(input: {
    id: string;
    tenantId: string;
    kind: ProviderKind;
    displayName: string;
    configCiphertext: Buffer;
    matchClaim?: MatchClaim;
    jitMode?: JitMode;
    jitEmailDomains?: string[];
    occurredAt: Date;
  }): IdentityProviderConfig {
    const c = new IdentityProviderConfig({
      id: input.id,
      tenantId: input.tenantId,
      kind: input.kind,
      displayName: input.displayName,
      enabled: false,
      configCiphertext: input.configCiphertext,
      matchClaim: input.matchClaim ?? 'email',
      jitMode: input.jitMode ?? 'domain_allowlist',
      jitEmailDomains: input.jitEmailDomains ?? [],
      createdAt: input.occurredAt,
      updatedAt: input.occurredAt,
      deletedAt: null,
    });
    c.addEvent(c.event('IdentityProviderConfigured', input.occurredAt));
    return c;
  }

  static rehydrate(s: IdentityProviderConfigSnapshot): IdentityProviderConfig {
    return new IdentityProviderConfig(s);
  }

  get tenantId(): string {
    return this.s.tenantId;
  }
  get kind(): ProviderKind {
    return this.s.kind;
  }
  get enabled(): boolean {
    return this.s.enabled;
  }
  get configCiphertext(): Buffer {
    return this.s.configCiphertext;
  }
  get jitEmailDomains(): readonly string[] {
    return this.s.jitEmailDomains;
  }

  enable(now: Date): void {
    if (!this.s.enabled) {
      this.s.enabled = true;
      this.touch(now);
    }
  }

  disable(now: Date): void {
    if (this.s.enabled) {
      this.s.enabled = false;
      this.touch(now);
    }
  }

  /** Update the matching / JIT rules (FR-015). */
  updateMatching(
    input: {
      matchClaim?: MatchClaim;
      jitMode?: JitMode;
      jitEmailDomains?: string[];
      displayName?: string;
    },
    now: Date,
  ): void {
    if (input.matchClaim !== undefined) this.s.matchClaim = input.matchClaim;
    if (input.jitMode !== undefined) this.s.jitMode = input.jitMode;
    if (input.jitEmailDomains !== undefined) this.s.jitEmailDomains = input.jitEmailDomains;
    if (input.displayName !== undefined) this.s.displayName = input.displayName;
    this.touch(now);
  }

  /** Replace the sealed config blob (re-validated by the service before this is called). */
  replaceConfig(configCiphertext: Buffer, now: Date): void {
    this.s.configCiphertext = configCiphertext;
    this.touch(now);
    this.addEvent(this.event('IdentityProviderConfigured', now));
  }

  /** A disabled or soft-deleted provider refuses new sign-ins (FR-001). */
  assertEnabled(): void {
    if (!this.s.enabled || this.s.deletedAt !== null) throw new ProviderNotFoundError();
  }

  softDelete(now: Date): void {
    this.s.deletedAt = now;
    this.s.enabled = false;
    this.touch(now);
  }

  private touch(now: Date): void {
    this.s.updatedAt = now;
  }

  private event(name: string, occurredAt: Date, extra: Record<string, unknown> = {}): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.s.tenantId,
      payload: { providerId: this.id, kind: this.s.kind, ...extra },
    };
  }

  snapshot(): IdentityProviderConfigSnapshot {
    return { ...this.s, jitEmailDomains: [...this.s.jitEmailDomains] };
  }
}
