import { Inject, Injectable } from '@nestjs/common';
import type { IdGenerator } from '@repo/shared-kernel';

import { ID_GENERATOR } from '../../../common/tokens';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { GstForbiddenError } from '../domain/errors';
import type { ProductTaxRuleRepository, SellerTaxProfileRepository } from '../domain/ports';
import type { ProductTaxRuleSnapshot, SellerTaxProfileSnapshot } from '../domain/types';
import { GST_DEFAULTS, type PriceMode, type SellerStatus } from '../gst.defaults';
import { PRODUCT_TAX_RULE_REPOSITORY, SELLER_TAX_PROFILE_REPOSITORY } from '../gst.tokens';

export interface SetSellerProfileInput {
  readonly status: SellerStatus;
  readonly gstin?: string | null;
  readonly registeredStateCode?: string | null;
  readonly legalName: string;
  readonly numberTemplate?: string;
  readonly invoicePrefix?: string;
  readonly creditNotePrefix?: string;
  readonly billOfSupplyPrefix?: string;
}

export interface SetProductTaxRuleInput {
  readonly ratePpm?: number;
  readonly hsnSac?: string;
  readonly priceMode?: PriceMode;
}

/**
 * Seller tax profile + per-product tax rule configuration (038, P2). All writes are admin-gated via
 * `PolicyService.canManageMembers` (FR-016, SC-009) and are upserts (idempotent — no Idempotency-Key).
 * Reads apply platform defaults so an unset product still resolves to 18% / SAC 999293 / inclusive.
 */
@Injectable()
export class GstConfigService {
  constructor(
    @Inject(SELLER_TAX_PROFILE_REPOSITORY)
    private readonly profiles: SellerTaxProfileRepository,
    @Inject(PRODUCT_TAX_RULE_REPOSITORY)
    private readonly rules: ProductTaxRuleRepository,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
  ) {}

  async setSellerProfile(
    actor: Principal,
    input: SetSellerProfileInput,
  ): Promise<SellerTaxProfileSnapshot> {
    this.assertAdmin(actor);
    const existing = await this.profiles.findByTenant(actor.tenantId);
    return this.profiles.upsert({
      id: existing?.id ?? this.ids.uuid(),
      tenantId: actor.tenantId,
      status: input.status,
      gstin: input.gstin ?? null,
      registeredStateCode: input.registeredStateCode ?? null,
      legalName: input.legalName,
      numberTemplate: input.numberTemplate ?? GST_DEFAULTS.NUMBER_TEMPLATE,
      invoicePrefix: input.invoicePrefix ?? GST_DEFAULTS.INVOICE_PREFIX,
      creditNotePrefix: input.creditNotePrefix ?? GST_DEFAULTS.CREDIT_NOTE_PREFIX,
      billOfSupplyPrefix: input.billOfSupplyPrefix ?? GST_DEFAULTS.BILL_OF_SUPPLY_PREFIX,
    });
  }

  /** A default (unregistered) view when the org has not configured a profile yet. */
  async getSellerProfile(actor: Principal): Promise<SellerTaxProfileSnapshot> {
    this.assertAdmin(actor);
    return (
      (await this.profiles.findByTenant(actor.tenantId)) ?? this.defaultProfile(actor.tenantId)
    );
  }

  async setProductTaxRule(
    actor: Principal,
    courseId: string,
    input: SetProductTaxRuleInput,
  ): Promise<ProductTaxRuleSnapshot> {
    this.assertAdmin(actor);
    const existing = await this.rules.find(actor.tenantId, courseId);
    return this.rules.upsert({
      id: existing?.id ?? this.ids.uuid(),
      tenantId: actor.tenantId,
      courseId,
      ratePpm: input.ratePpm ?? GST_DEFAULTS.RATE_PPM,
      hsnSac: input.hsnSac ?? GST_DEFAULTS.SAC,
      priceMode: input.priceMode ?? 'inclusive',
    });
  }

  /** Resolved with platform defaults when no rule is configured for the course. */
  async getProductTaxRule(actor: Principal, courseId: string): Promise<ProductTaxRuleSnapshot> {
    this.assertAdmin(actor);
    return (
      (await this.rules.find(actor.tenantId, courseId)) ??
      this.defaultRule(actor.tenantId, courseId)
    );
  }

  private defaultProfile(tenantId: string): SellerTaxProfileSnapshot {
    return {
      id: '',
      tenantId,
      status: 'unregistered',
      gstin: null,
      registeredStateCode: null,
      legalName: '',
      numberTemplate: GST_DEFAULTS.NUMBER_TEMPLATE,
      invoicePrefix: GST_DEFAULTS.INVOICE_PREFIX,
      creditNotePrefix: GST_DEFAULTS.CREDIT_NOTE_PREFIX,
      billOfSupplyPrefix: GST_DEFAULTS.BILL_OF_SUPPLY_PREFIX,
    };
  }

  private defaultRule(tenantId: string, courseId: string): ProductTaxRuleSnapshot {
    return {
      id: '',
      tenantId,
      courseId,
      ratePpm: GST_DEFAULTS.RATE_PPM,
      hsnSac: GST_DEFAULTS.SAC,
      priceMode: 'inclusive',
    };
  }

  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new GstForbiddenError('GST configuration requires an administrator');
    }
  }
}
