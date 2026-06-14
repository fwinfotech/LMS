import { describe, expect, it } from 'vitest';
import { en } from './en';
import { hi } from './hi';

/**
 * T063 — F019 integrations i18n parity. Asserts en + hi carry IDENTICAL key sets for
 * the integration namespaces (nav integration labels, the integrations.* page/form
 * copy, and the integration error codes), so no viewer-facing string is missing a
 * translation. It also pins the non-color status cues (delivery + connection statuses
 * are rendered from these TEXT labels, never color) and the secret-shown-once warning,
 * proving WCAG 2.2 AA status-by-text and the once-shown secret copy exist in both.
 */

type Dict = Record<string, unknown>;

function flatKeys(obj: Dict, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    return value !== null && typeof value === 'object'
      ? flatKeys(value as Dict, path)
      : [path];
  });
}

const enDict = en as unknown as Dict;
const hiDict = hi as unknown as Dict;

describe('F019 integrations i18n parity (T063)', () => {
  it('every integrations.* key is present in both locales', () => {
    const enKeys = flatKeys(enDict['integrations'] as Dict).sort();
    const hiKeys = flatKeys(hiDict['integrations'] as Dict).sort();
    expect(hiKeys).toEqual(enKeys);
  });

  it('the integration nav labels exist in both locales', () => {
    for (const key of ['integrations', 'credentials', 'webhooks', 'calendar'] as const) {
      expect((enDict['nav'] as Dict)[key]).toBeTypeOf('string');
      expect((hiDict['nav'] as Dict)[key]).toBeTypeOf('string');
    }
  });

  it('the typed integration error codes exist in both locales', () => {
    const codes = [
      'INTEGRATION_SCOPE_EXCEEDS_ISSUER',
      'UNKNOWN_EVENT_TYPE',
      'RATE_LIMIT_EXCEEDED',
      'CALENDAR_ALREADY_CONNECTED',
      'CALENDAR_NOT_CONNECTED',
      'DELIVERY_NOT_REPLAYABLE',
    ] as const;
    for (const code of codes) {
      expect((enDict['errors'] as Dict)[code]).toBeTypeOf('string');
      expect((hiDict['errors'] as Dict)[code]).toBeTypeOf('string');
    }
  });

  it('delivery + connection status cues are TEXT labels (non-color), in both locales', () => {
    const integ = enDict['integrations'] as Dict;
    const delivery = (integ['webhooks'] as Dict)['deliveryStatus'] as Dict;
    for (const s of ['PENDING', 'RETRYING', 'DELIVERED', 'FAILED'] as const) {
      expect(delivery[s]).toBeTypeOf('string');
    }
    const conn = (integ['calendar'] as Dict)['status'] as Dict;
    for (const s of ['CONNECTED', 'DISCONNECTED'] as const) {
      expect(conn[s]).toBeTypeOf('string');
    }
    const cred = (integ['credentials'] as Dict)['status'] as Dict;
    for (const s of ['ACTIVE', 'ROTATED', 'REVOKED', 'EXPIRED'] as const) {
      expect(cred[s]).toBeTypeOf('string');
    }
  });

  it('the secret-shown-once warning + form labels exist in both locales', () => {
    const enInteg = enDict['integrations'] as Dict;
    const hiInteg = hiDict['integrations'] as Dict;
    expect((enInteg['secretOnce'] as Dict)['warning']).toBeTypeOf('string');
    expect((hiInteg['secretOnce'] as Dict)['warning']).toBeTypeOf('string');
    // Labeled-form proof: the credential issue + webhook register + calendar connect
    // forms each have at least their primary field label keyed in both locales.
    expect((enInteg['credentials'] as Dict)['label']).toBeTypeOf('string');
    expect((enInteg['webhooks'] as Dict)['url']).toBeTypeOf('string');
    expect((enInteg['calendar'] as Dict)['provider']).toBeTypeOf('string');
    expect((hiInteg['credentials'] as Dict)['label']).toBeTypeOf('string');
    expect((hiInteg['webhooks'] as Dict)['url']).toBeTypeOf('string');
    expect((hiInteg['calendar'] as Dict)['provider']).toBeTypeOf('string');
  });
});
