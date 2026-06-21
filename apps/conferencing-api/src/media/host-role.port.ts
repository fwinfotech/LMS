import { Injectable } from '@nestjs/common';

/**
 * Feature 028 (T11) — the HOST-ROLE read-model seam (US4, plan "Avoid the
 * meetings↔media cycle"). Media role resolution must consult the MEETINGS-owned
 * MeetingHostGrant ledger (a promoted co-host / a transferred primary host resolves
 * to HOST), but MediaModule must NOT import MeetingsModule and MeetingsModule must NOT
 * import MediaModule. So the resolution is brokered through a @Global
 * {@link HostRoleRegistry} (the IntegrationEventBus self-registration precedent): the
 * registry is the bound HOST_ROLE_PORT (a singleton both modules inject without
 * importing each other), and the meetings-owned HostGrantService registers itself as
 * the real delegate at `onModuleInit`. Until/unless a delegate registers, the registry
 * returns `false` (no grant-driven host upgrade) so the media plane works standalone and
 * a never-promoted identity is never accidentally a host.
 */
export interface HostRoleQuery {
  readonly organizationId: string;
  readonly meetingId: string;
  readonly occurrenceId: string | null;
  readonly resolvedIdentityKey: string;
}

export interface HostRolePort {
  /**
   * Does an ACTIVE (non-superseded) MeetingHostGrant resolve this identity to HOST
   * for this meeting (co-host OR transferred primary host)? Default `false`.
   */
  resolvesToHost(query: HostRoleQuery): Promise<boolean>;
}

export const HOST_ROLE_PORT = Symbol('HOST_ROLE_PORT');

/**
 * The @Global broker (the bound HOST_ROLE_PORT). Delegates to a registered real
 * resolver; returns `false` when none is registered (the documented safe default —
 * the media plane resolves roles standalone). The meetings-owned HostGrantService
 * calls {@link register} at `onModuleInit`.
 */
@Injectable()
export class HostRoleRegistry implements HostRolePort {
  private delegate: HostRolePort | null = null;

  register(delegate: HostRolePort): void {
    this.delegate = delegate;
  }

  async resolvesToHost(query: HostRoleQuery): Promise<boolean> {
    if (this.delegate === null) return false;
    return this.delegate.resolvesToHost(query);
  }
}
