import { Injectable } from '@nestjs/common';

import { DEFAULT_LOCALE, type NotificationLocale } from '../builtin-templates.js';

/**
 * T019 — recipient locale resolution (FR-005, build-order forward dep on 001/014).
 * There is NO per-account locale column in the schema today, so the safe-default
 * adapter resolves to the org default / English. When 001/014 add a stored recipient
 * locale preference, the binding repoints; the interface is unchanged.
 */
export interface RecipientLocaleQuery {
  readonly organizationId: string;
  readonly recipientAccountId?: string | null | undefined;
  readonly recipientGuestId?: string | null | undefined;
}

export interface RecipientLocalePort {
  resolve(query: RecipientLocaleQuery): Promise<NotificationLocale>;
}

export const RECIPIENT_LOCALE_PORT = Symbol('RECIPIENT_LOCALE_PORT');

/** Safe default: org-default / English (the documented FR-005 fallback). */
@Injectable()
export class DefaultRecipientLocaleAdapter implements RecipientLocalePort {
  async resolve(): Promise<NotificationLocale> {
    return DEFAULT_LOCALE;
  }
}
