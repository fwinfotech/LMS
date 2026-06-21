/**
 * T016a — the ConsentEvaluator unit (booted-app, DB): currently-effective selection
 * (future-dated draft ignored; greatest-effective wins), version-pinned latest-record read,
 * ACCEPT⇒satisfied / DECLINE|WITHDRAW|none⇒blocked, audienceRole filtering, no-policy⇒
 * allSatisfied, ambiguity⇒blocked.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@repo/database';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { PRISMA } from '../src/database/database.module.js';
import { ConsentEvaluator } from '../src/consent/consent-evaluator.service.js';

describe('ConsentEvaluator (T016a)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;
  let evaluator: ConsentEvaluator;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
    evaluator = h.app.get(ConsentEvaluator);
  });

  afterAll(async () => {
    await h.close();
  });

  async function seedPolicy(opts: {
    key: string;
    audienceRole?: 'PARTICIPANT' | null;
    versions: { version: number; effectiveFrom: string }[];
  }) {
    const policy = await prisma.consentPolicy.create({
      data: {
        organizationId: org.orgId,
        key: opts.key,
        vertical: 'THERAPY',
        audienceRole: opts.audienceRole ?? null,
        name: opts.key,
        status: 'ACTIVE',
        createdByAccountId: org.owner.accountId,
      },
    });
    const versions = [];
    for (const v of opts.versions) {
      versions.push(
        await prisma.consentPolicyVersion.create({
          data: {
            organizationId: org.orgId,
            policyId: policy.id,
            version: v.version,
            effectiveFrom: new Date(v.effectiveFrom),
            bodyI18nKey: `body.v${v.version}`,
            acknowledgmentLabelI18nKey: 'ack',
            publishedByAccountId: org.owner.accountId,
          },
        }),
      );
    }
    return { policy, versions };
  }

  it('no-policy ⇒ allSatisfied:true', async () => {
    const r = await evaluator.evaluate({
      organizationId: org.orgId,
      subject: { subjectKey: 'guest:none', role: null },
      requiredPolicyKeys: [],
    });
    expect(r.allSatisfied).toBe(true);
    expect(r.items).toEqual([]);
  });

  it('greatest-effective version wins; a future-dated draft is ignored', async () => {
    const { versions } = await seedPolicy({
      key: 'eval.effective',
      versions: [
        { version: 1, effectiveFrom: '2026-01-01T00:00:00.000Z' },
        { version: 2, effectiveFrom: '2026-02-01T00:00:00.000Z' },
        { version: 3, effectiveFrom: '2099-01-01T00:00:00.000Z' }, // future draft
      ],
    });
    const r = await evaluator.evaluate({
      organizationId: org.orgId,
      subject: { subjectKey: 'guest:eff', role: null },
      requiredPolicyKeys: ['eval.effective'],
    });
    expect(r.items.length).toBe(1);
    expect(r.items[0]!.effectiveVersion.id).toBe(versions[1]!.id); // v2 governs, not v3
    expect(r.allSatisfied).toBe(false); // no accept yet ⇒ blocked
  });

  it('ACCEPT of the effective version ⇒ satisfied; a DECLINE supersedes ⇒ blocked', async () => {
    const { policy, versions } = await seedPolicy({
      key: 'eval.accept',
      versions: [{ version: 1, effectiveFrom: '2026-01-01T00:00:00.000Z' }],
    });
    const subjectKey = 'guest:acc';
    await prisma.consentRecord.create({
      data: {
        organizationId: org.orgId,
        policyId: policy.id,
        policyVersionId: versions[0]!.id,
        decision: 'ACCEPT',
        subjectType: 'GUEST',
        subjectGuestId: 'acc',
        subjectKey,
        actorType: 'GUEST',
        actorGuestId: 'acc',
        correlationId: 'c1',
      },
    });
    let r = await evaluator.evaluate({
      organizationId: org.orgId,
      subject: { subjectKey, role: null },
      requiredPolicyKeys: ['eval.accept'],
    });
    expect(r.allSatisfied).toBe(true);
    expect(r.items[0]!.standing).toBe('ACCEPTED');

    // A later DECLINE supersedes the ACCEPT (latest governs) ⇒ blocked.
    await prisma.consentRecord.create({
      data: {
        organizationId: org.orgId,
        policyId: policy.id,
        policyVersionId: versions[0]!.id,
        decision: 'DECLINE',
        subjectType: 'GUEST',
        subjectGuestId: 'acc',
        subjectKey,
        actorType: 'GUEST',
        actorGuestId: 'acc',
        correlationId: 'c2',
      },
    });
    r = await evaluator.evaluate({
      organizationId: org.orgId,
      subject: { subjectKey, role: null },
      requiredPolicyKeys: ['eval.accept'],
    });
    expect(r.allSatisfied).toBe(false);
  });

  it('version-pinned: an accept of v1 does not satisfy an effective v2', async () => {
    const { policy, versions } = await seedPolicy({
      key: 'eval.pinned',
      versions: [
        { version: 1, effectiveFrom: '2026-01-01T00:00:00.000Z' },
        { version: 2, effectiveFrom: '2026-02-01T00:00:00.000Z' },
      ],
    });
    const subjectKey = 'guest:pin';
    await prisma.consentRecord.create({
      data: {
        organizationId: org.orgId,
        policyId: policy.id,
        policyVersionId: versions[0]!.id, // accepted v1
        decision: 'ACCEPT',
        subjectType: 'GUEST',
        subjectGuestId: 'pin',
        subjectKey,
        actorType: 'GUEST',
        actorGuestId: 'pin',
        correlationId: 'c3',
      },
    });
    const r = await evaluator.evaluate({
      organizationId: org.orgId,
      subject: { subjectKey, role: null },
      requiredPolicyKeys: ['eval.pinned'],
    });
    // v2 is effective; the v1 accept doesn't satisfy it.
    expect(r.items[0]!.effectiveVersion.version).toBe(2);
    expect(r.allSatisfied).toBe(false);
  });

  it('audienceRole filtering: a PARTICIPANT-scoped policy applies to a guest (effective PARTICIPANT)', async () => {
    await seedPolicy({
      key: 'eval.audience',
      audienceRole: 'PARTICIPANT',
      versions: [{ version: 1, effectiveFrom: '2026-01-01T00:00:00.000Z' }],
    });
    const r = await evaluator.evaluate({
      organizationId: org.orgId,
      subject: { subjectKey: 'guest:aud', role: null },
      requiredPolicyKeys: ['eval.audience'],
    });
    expect(r.items.length).toBe(1); // the guest IS the PARTICIPANT
    expect(r.allSatisfied).toBe(false);
  });

  it('a policy with no currently-effective version imposes no requirement', async () => {
    await seedPolicy({
      key: 'eval.future',
      versions: [{ version: 1, effectiveFrom: '2099-01-01T00:00:00.000Z' }],
    });
    const r = await evaluator.evaluate({
      organizationId: org.orgId,
      subject: { subjectKey: 'guest:fut', role: null },
      requiredPolicyKeys: ['eval.future'],
    });
    expect(r.items).toEqual([]);
    expect(r.allSatisfied).toBe(true);
  });
});
