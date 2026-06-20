/** DI tokens for the operator recovery console (053). One Symbol per port (Art. XII). */
export const OPERATOR_GRANT_REPOSITORY = Symbol('OPERATOR_GRANT_REPOSITORY');
export const RECOVERY_RESOLUTION_REPOSITORY = Symbol('RECOVERY_RESOLUTION_REPOSITORY');
export const DEAD_LETTER_SOURCE = Symbol('DEAD_LETTER_SOURCE');
export const PARKED_DELIVERY_SOURCE = Symbol('PARKED_DELIVERY_SOURCE');
export const RECOVERABLE_REQUEST_SOURCE = Symbol('RECOVERABLE_REQUEST_SOURCE');
export const REPLAY_RESEND_PORT = Symbol('REPLAY_RESEND_PORT');
export const REQUEST_RETRY_PORT = Symbol('REQUEST_RETRY_PORT');
/** Operator-tunable safety knobs (FR-016); bound from config so the service stays infra-free. */
export const RECOVERY_CONFIG = Symbol('RECOVERY_CONFIG');
