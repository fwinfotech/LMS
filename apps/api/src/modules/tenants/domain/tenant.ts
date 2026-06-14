import { AggregateRoot, type DomainEvent, InvalidStateTransitionError } from '@repo/shared-kernel';

export type TenantStatus = 'active' | 'suspended' | 'archived';

export interface Branding {
  logoUrl?: string | undefined;
  primary?: string | undefined;
  accent?: string | undefined;
}

export interface TenantSnapshot {
  id: string;
  handle: string;
  name: string;
  status: TenantStatus;
  contactEmail?: string | undefined;
  defaultLocale: string;
  defaultTimezone: string;
  branding: Branding;
}

const ALLOWED: Record<TenantStatus, readonly TenantStatus[]> = {
  active: ['suspended', 'archived'],
  suspended: ['active', 'archived'],
  archived: [],
};

/** Organization aggregate (Art. IV). Business rules live here; persistence is the repo's concern. */
export class Tenant extends AggregateRoot<string> {
  private constructor(
    id: string,
    private name_: string,
    private status_: TenantStatus,
    private contactEmail_: string | undefined,
    private defaultLocale_: string,
    private defaultTimezone_: string,
    private branding_: Branding,
    readonly handle: string,
  ) {
    super(id);
  }

  static create(input: {
    id: string;
    handle: string;
    name: string;
    contactEmail?: string;
    defaultLocale?: string;
    defaultTimezone?: string;
    occurredAt: Date;
  }): Tenant {
    const t = new Tenant(
      input.id,
      input.name,
      'active',
      input.contactEmail,
      input.defaultLocale ?? 'en',
      input.defaultTimezone ?? 'Asia/Kolkata',
      {},
      input.handle,
    );
    t.addEvent(t.event('OrganizationCreated', input.occurredAt));
    return t;
  }

  static rehydrate(s: TenantSnapshot): Tenant {
    return new Tenant(
      s.id,
      s.name,
      s.status,
      s.contactEmail,
      s.defaultLocale,
      s.defaultTimezone,
      s.branding,
      s.handle,
    );
  }

  updateProfile(input: {
    name?: string;
    contactEmail?: string;
    defaultLocale?: string;
    defaultTimezone?: string;
  }): void {
    if (input.name !== undefined) this.name_ = input.name;
    if (input.contactEmail !== undefined) this.contactEmail_ = input.contactEmail;
    if (input.defaultLocale !== undefined) this.defaultLocale_ = input.defaultLocale;
    if (input.defaultTimezone !== undefined) this.defaultTimezone_ = input.defaultTimezone;
  }

  updateBranding(branding: Branding): void {
    this.branding_ = { ...this.branding_, ...branding };
  }

  changeStatus(next: TenantStatus, occurredAt: Date): void {
    if (next === this.status_) return;
    if (!ALLOWED[this.status_].includes(next)) {
      throw new InvalidStateTransitionError(
        `Cannot change organization status ${this.status_} → ${next}`,
      );
    }
    this.status_ = next;
    this.addEvent(this.event('OrganizationStatusChanged', occurredAt, { status: next }));
  }

  private event(name: string, occurredAt: Date, extra: Record<string, unknown> = {}): DomainEvent {
    return {
      name,
      occurredAt,
      tenantId: this.id,
      payload: { tenantId: this.id, handle: this.handle, ...extra },
    };
  }

  snapshot(): TenantSnapshot {
    return {
      id: this.id,
      handle: this.handle,
      name: this.name_,
      status: this.status_,
      contactEmail: this.contactEmail_,
      defaultLocale: this.defaultLocale_,
      defaultTimezone: this.defaultTimezone_,
      branding: this.branding_,
    };
  }
}
