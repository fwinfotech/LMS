import { describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { GstForbiddenError } from '../domain/errors';
import { fakeIds, FakeProductRuleRepo, FakeSellerProfileRepo } from './fakes';
import { GstConfigService } from './gst-config.service';

const make = () => {
  const profiles = new FakeSellerProfileRepo();
  const rules = new FakeProductRuleRepo();
  const svc = new GstConfigService(profiles, rules, new PolicyService(), fakeIds);
  return { svc, profiles, rules };
};

const admin: Principal = { accountId: 'a1', tenantId: 't1', role: 'org_admin' };
const learner: Principal = { accountId: 'l1', tenantId: 't1', role: 'learner' };

describe('GstConfigService (038, P2)', () => {
  it('admin upsert round-trips the seller profile', async () => {
    const { svc } = make();
    const saved = await svc.setSellerProfile(admin, {
      status: 'registered',
      gstin: '27ABCDE1234F1Z5',
      registeredStateCode: '27',
      legalName: 'Acme Learning',
    });
    expect(saved.status).toBe('registered');
    const read = await svc.getSellerProfile(admin);
    expect(read.gstin).toBe('27ABCDE1234F1Z5');
    expect(read.invoicePrefix).toBe('INV');
  });

  it('SC-009: a non-admin write is refused', async () => {
    const { svc } = make();
    await expect(
      svc.setSellerProfile(learner, { status: 'registered', legalName: 'x' }),
    ).rejects.toBeInstanceOf(GstForbiddenError);
    await expect(svc.setProductTaxRule(learner, 'c1', { ratePpm: 180000 })).rejects.toBeInstanceOf(
      GstForbiddenError,
    );
  });

  it('returns a default unregistered profile when unset', async () => {
    const { svc } = make();
    const read = await svc.getSellerProfile(admin);
    expect(read.status).toBe('unregistered');
    expect(read.numberTemplate).toBe('{PREFIX}/{FY}/{NNNNNN}');
  });

  it('product tax rule defaults to 18% / SAC 999293 / inclusive when unset', async () => {
    const { svc } = make();
    const rule = await svc.getProductTaxRule(admin, 'c1');
    expect(rule.ratePpm).toBe(180000);
    expect(rule.hsnSac).toBe('999293');
    expect(rule.priceMode).toBe('inclusive');
  });

  it('product tax rule upsert stores overrides', async () => {
    const { svc } = make();
    await svc.setProductTaxRule(admin, 'c1', {
      ratePpm: 0,
      hsnSac: '999294',
      priceMode: 'exclusive',
    });
    const rule = await svc.getProductTaxRule(admin, 'c1');
    expect(rule.ratePpm).toBe(0);
    expect(rule.priceMode).toBe('exclusive');
  });
});
