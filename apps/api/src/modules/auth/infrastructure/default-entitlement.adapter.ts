import { Injectable } from '@nestjs/common';

import type { EntitlementPort } from '../domain/ports';

/** Default-allow entitlement (FR-015). Billing (029) replaces this with the real paid-access check. */
@Injectable()
export class DefaultEntitlementAdapter implements EntitlementPort {
  async isAllowed(): Promise<boolean> {
    return true;
  }
}
