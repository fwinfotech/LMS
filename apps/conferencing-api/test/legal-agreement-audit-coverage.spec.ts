/**
 * Feature 026 — audit coverage (SC-006). Every legal-agreement lifecycle event + the org
 * acceptance is recorded in the hash-chained trail (agreement_published / version_published /
 * agreement_retired / accepted) with the agreement id/key/type/version, and NONE carries the
 * signatory name/title or the agreement body (the payload-scrub + typed-constructor guarantee,
 * PII-free).
 */
import { LEGAL_AGREEMENT_ACTIONS } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { api } from './helpers.js';
import {
  acceptLegalAgreement,
  createLegalAgreement,
  publishLegalVersion,
} from './legal-agreement-helpers.js';

const SECRET_SIGNER = 'SECRET-SIGNER-NAME-must-never-appear';
const SECRET_TITLE = 'SECRET-TITLE-must-never-appear';
const SECRET_BODY = 'SECRET-AGREEMENT-BODY-must-never-appear';

describe('Legal-agreement audit coverage (SC-006, PII-free)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('LEGAL_AGREEMENT_ACTIONS is a known catalog (the recorder allowlist accepts them)', () => {
    expect(LEGAL_AGREEMENT_ACTIONS).toContain('legal.agreement_published');
    expect(LEGAL_AGREEMENT_ACTIONS).toContain('legal.version_published');
    expect(LEGAL_AGREEMENT_ACTIONS).toContain('legal.agreement_retired');
    expect(LEGAL_AGREEMENT_ACTIONS).toContain('legal.accepted');
  });

  it('INVARIANT: every legal.* lifecycle event is recorded, attributed, and PII-FREE', async () => {
    // Author (with a SECRET body) → agreement_published + version_published.
    const created = await createLegalAgreement(h, org, org.owner.accessToken, {
      key: 'audit.dpa',
      bodyByLocale: { en: SECRET_BODY },
    });
    const id = created.body['id'] as string;

    // Publish v2 → version_published.
    await publishLegalVersion(h, org, org.owner.accessToken, id, {
      version: 2,
      effectiveFrom: '2026-01-02T00:00:00.000Z',
      bodyByLocale: { en: SECRET_BODY },
    });

    // Accept (with a SECRET signer name/title) → accepted.
    const accept = await acceptLegalAgreement(h, org, org.owner.accessToken, id, {
      signerName: SECRET_SIGNER,
      signerTitle: SECRET_TITLE,
    });
    expect(accept.status).toBe(201);

    // Retire → agreement_retired.
    await api(h, 'POST', `/orgs/${org.orgId}/legal-agreements/${id}/retire`, {
      token: org.owner.accessToken,
    });

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: { in: [...LEGAL_AGREEMENT_ACTIONS] },
    });
    const actions = new Set(events.map((e) => e.action));
    // All four legal.* actions are present.
    expect(actions.has('legal.agreement_published')).toBe(true);
    expect(actions.has('legal.version_published')).toBe(true);
    expect(actions.has('legal.agreement_retired')).toBe(true);
    expect(actions.has('legal.accepted')).toBe(true);

    for (const e of events) {
      // Attributed to the acting Owner; hash-chained (sequence assigned).
      expect(e.actorType).toBe('ACCOUNT');
      expect(e.actorAccountId).toBe(org.owner.accountId);
      // PII-FREE: no signatory name/title and no agreement body in any payload.
      const blob = JSON.stringify(e.newValue ?? {}) + JSON.stringify(e.oldValue ?? {});
      expect(blob).not.toContain(SECRET_SIGNER);
      expect(blob).not.toContain(SECRET_TITLE);
      expect(blob).not.toContain(SECRET_BODY);
    }

    // The accepted event specifically carries the pinned version + key/type, never the signer.
    const accepted = events.find((e) => e.action === 'legal.accepted');
    expect(accepted).toBeDefined();
    const payload = accepted!.newValue as Record<string, unknown> | null;
    expect(payload).not.toBeNull();
    // Pinned to the currently-effective version at accept time — v2 (effective 2026-01-02,
    // published before the accept), NOT v1.
    expect(payload!['version']).toBe(2);
    expect(payload!['key']).toBe('audit.dpa');
    expect(payload!['agreementType']).toBe('DPA');
    expect(payload).not.toHaveProperty('signerName');
    expect(payload).not.toHaveProperty('signerTitle');
  });
});
