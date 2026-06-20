import { Injectable } from '@nestjs/common';

import { ConsentService } from '../../consent/application/consent.service';
import type { ConsentGatePort } from '../domain/ports';

/** 033 — ConsentGate (Art. VI). Delegates to 009's ConsentService for the `contact_details` purpose. */
@Injectable()
export class ConsentGateAdapter implements ConsentGatePort {
  constructor(private readonly consent: ConsentService) {}

  async isContactGranted(tenantId: string, recipientId: string): Promise<boolean> {
    return this.consent.isGranted(tenantId, recipientId, 'contact_details');
  }
}
