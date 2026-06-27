import { Injectable } from '@nestjs/common';

/** What a product can tell us about one of its accounts (enough to prove the email matches). */
export interface ProviderAccount {
  email: string;
}

/**
 * Resolve a product's accounts both ways: `byId` (for an explicit link — proves the email of a given
 * product account) and `byEmail` (for auto-link — finds the product account that shares the caller's
 * verified email, or null). Both are case-insensitive on email and exclude erased accounts.
 */
export interface ProviderAccountResolver {
  byId(providerAccountId: string): Promise<ProviderAccount | null>;
  byEmail(email: string): Promise<{ id: string } | null>;
}

/**
 * Cross-module seam for identity linking (integration workstream A). Each merged product registers a
 * resolver that looks up one of its accounts by id, so the identity module can verify an email match
 * without importing every product's data layer (the registry pattern — early module owns the port, late
 * modules fill it at init). `conferencing` (VideoMeet `VmAccount`) is registered by the identity module
 * itself; `workspace` (NovaFlow raw `accounts`) is a follow-up registered by the workspace module.
 */
@Injectable()
export class ProviderResolverRegistry {
  private readonly resolvers = new Map<string, ProviderAccountResolver>();

  /** Register a product's resolver. A second registration for the same provider is a programming error. */
  register(provider: string, resolver: ProviderAccountResolver): void {
    if (this.resolvers.has(provider)) {
      throw new Error(`provider account resolver for '${provider}' already registered`);
    }
    this.resolvers.set(provider, resolver);
  }

  get(provider: string): ProviderAccountResolver | undefined {
    return this.resolvers.get(provider);
  }

  /** Providers that currently have a resolver (i.e. can be linked). */
  available(): string[] {
    return [...this.resolvers.keys()];
  }
}
