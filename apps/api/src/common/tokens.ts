/** DI tokens binding shared-kernel ports to infrastructure implementations (Art. XII). */
export const REDIS = Symbol('REDIS');
export const CLOCK = Symbol('CLOCK');
export const ID_GENERATOR = Symbol('ID_GENERATOR');
export const CACHE = Symbol('CACHE');
export const RATE_LIMIT = Symbol('RATE_LIMIT');
export const AUDIT_RECORD = Symbol('AUDIT_RECORD');
