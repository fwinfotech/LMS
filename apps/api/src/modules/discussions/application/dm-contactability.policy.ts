import { Inject, Injectable } from '@nestjs/common';

import { DM_CONTACTABILITY_PORT } from '../discussions.tokens';
import type { DmContactabilityPort } from '../domain/ports';
import type { DmScope } from '../domain/value-objects';

/**
 * 049 — server-side DM eligibility, evaluated on EVERY send and fail-closed (FR-007, INV-6). Under the
 * default `share_course` scope a member may message only someone they share a course context with
 * (co-enrolled, or learner↔owning-instructor); under the per-org `org` scope any two members of the same
 * tenant may message. A member may never message themselves.
 */
@Injectable()
export class DmContactabilityPolicy {
  constructor(@Inject(DM_CONTACTABILITY_PORT) private readonly port: DmContactabilityPort) {}

  async canMessage(
    tenantId: string,
    actorId: string,
    targetId: string,
    scope: DmScope,
  ): Promise<boolean> {
    if (actorId === targetId) return false; // no self-DM
    return this.port.canMessage(tenantId, actorId, targetId, scope);
  }
}
