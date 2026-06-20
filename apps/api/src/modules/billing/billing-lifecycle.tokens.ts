/**
 * DI tokens for the 042 money-lifecycle (refund / renewal / dunning / cancellation / config), alongside
 * 029's billing providers. The two PORT tokens are inverted dependencies (Art. XII): the credit-note ref
 * resolver (038) and the entitlement-revoke capability (039) are bound to the real modules at init, with
 * default adapters until they are present.
 */
export const REFUND_REPOSITORY = Symbol('REFUND_REPOSITORY');
export const DUNNING_REPOSITORY = Symbol('DUNNING_REPOSITORY');
export const BILLING_CONFIG_REPOSITORY = Symbol('BILLING_CONFIG_REPOSITORY');
export const RENEWAL_REPOSITORY = Symbol('RENEWAL_REPOSITORY');
export const CREDIT_NOTE_PORT = Symbol('CREDIT_NOTE_PORT');
export const REVOKE_ENTITLEMENT_PORT = Symbol('REVOKE_ENTITLEMENT_PORT');
