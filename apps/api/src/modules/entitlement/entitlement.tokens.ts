/** DI symbols for the 035 entitlement guard (internal capability; no HTTP routes). */
export const COURSE_ACCESS_REQUIREMENT = Symbol('COURSE_ACCESS_REQUIREMENT');
export const PROVIDER_PROBE = Symbol('PROVIDER_PROBE');
export const FALLBACK_GRANT_SIGNAL = Symbol('FALLBACK_GRANT_SIGNAL');
export const FALLBACK_GRANT_COUNTER = Symbol('FALLBACK_GRANT_COUNTER');

/** DI symbols for the 039 paid-entitlement resolver + grant lifecycle. */
export const ENTITLEMENT_REPOSITORY = Symbol('ENTITLEMENT_REPOSITORY');
export const SEAT_GRANT_REPOSITORY = Symbol('SEAT_GRANT_REPOSITORY');
export const COURSE_PRODUCT_LOOKUP = Symbol('COURSE_PRODUCT_LOOKUP');
export const REFUND_REPORT_PORT = Symbol('REFUND_REPORT_PORT');
export const ENROLLMENT_ACCESS_PORT = Symbol('ENROLLMENT_ACCESS_PORT');
export const SUBSCRIPTION_LIFECYCLE_PORT = Symbol('SUBSCRIPTION_LIFECYCLE_PORT');
