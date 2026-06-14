import { AggregateRoot, type DomainEvent, InvalidStateTransitionError } from '@repo/shared-kernel';

import { AccountLockedError, AccountNotVerifiedError } from './errors';
import type { RoleName } from './role';

export type AccountStatus = 'pending' | 'active' | 'suspended';

const MAX_FAILED = 5;
const LOCK_MS = 60_000;

export interface AccountSnapshot {
  id: string;
  tenantId: string;
  email: string;
  passwordHash: string;
  status: AccountStatus;
  emailVerified: boolean;
  role: RoleName;
  passwordChangedAt: Date;
  failedLogins: number;
  lockedUntil: Date | null;
}

/** Account aggregate (Art. V). Lockout, verification, password/role changes live here. */
export class Account extends AggregateRoot<string> {
  private constructor(private s: AccountSnapshot) {
    super(s.id);
  }

  static register(input: {
    id: string;
    tenantId: string;
    email: string;
    passwordHash: string;
    role?: RoleName;
    occurredAt: Date;
  }): Account {
    const a = new Account({
      id: input.id,
      tenantId: input.tenantId,
      email: input.email,
      passwordHash: input.passwordHash,
      status: 'pending',
      emailVerified: false,
      role: input.role ?? 'learner',
      passwordChangedAt: input.occurredAt,
      failedLogins: 0,
      lockedUntil: null,
    });
    a.addEvent(a.event('AccountRegistered', input.occurredAt));
    return a;
  }

  static rehydrate(s: AccountSnapshot): Account {
    return new Account(s);
  }

  get tenantId(): string {
    return this.s.tenantId;
  }
  get email(): string {
    return this.s.email;
  }
  get role(): RoleName {
    return this.s.role;
  }
  get passwordHash(): string {
    return this.s.passwordHash;
  }

  verifyEmail(now: Date): void {
    this.s.emailVerified = true;
    if (this.s.status === 'pending') this.s.status = 'active';
    this.addEvent(this.event('AccountVerified', now));
  }

  assertNotLocked(now: Date): void {
    if (this.s.lockedUntil !== null && this.s.lockedUntil > now) throw new AccountLockedError();
  }

  assertActive(): void {
    if (!this.s.emailVerified || this.s.status !== 'active') throw new AccountNotVerifiedError();
  }

  recordFailedLogin(now: Date): void {
    this.s.failedLogins += 1;
    if (this.s.failedLogins >= MAX_FAILED) {
      this.s.lockedUntil = new Date(now.getTime() + LOCK_MS);
      this.s.failedLogins = 0;
    }
  }

  recordSuccessfulLogin(): void {
    this.s.failedLogins = 0;
    this.s.lockedUntil = null;
  }

  changePassword(passwordHash: string, now: Date): void {
    this.s.passwordHash = passwordHash;
    this.s.passwordChangedAt = now;
    this.addEvent(this.event('PasswordChanged', now));
  }

  assignRole(role: RoleName, now: Date): void {
    this.s.role = role;
    this.addEvent(this.event('RoleChanged', now, { role }));
  }

  deactivate(now: Date): void {
    if (this.s.status !== 'suspended') {
      this.s.status = 'suspended';
      this.addEvent(this.event('MemberDeactivated', now));
    }
  }

  activate(now: Date): void {
    // Admin activation only un-suspends; a pending account must still verify its email first.
    if (this.s.status === 'pending') {
      throw new InvalidStateTransitionError(
        'A pending account must verify its email before activation',
      );
    }
    if (this.s.status !== 'active') {
      this.s.status = 'active';
      this.addEvent(this.event('MemberActivated', now));
    }
  }

  private event(name: string, occurredAt: Date, extra: Record<string, unknown> = {}): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.s.tenantId,
      payload: { accountId: this.id, ...extra },
    };
  }

  snapshot(): AccountSnapshot {
    return { ...this.s };
  }
}
