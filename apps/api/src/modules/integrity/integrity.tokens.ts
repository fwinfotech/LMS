/** DI tokens for the 045 academic-integrity module (ports → adapters / providers). */
export const INTEGRITY_REPOSITORY = Symbol('INTEGRITY_REPOSITORY');
export const PEER_CORPUS_LOOKUP = Symbol('PEER_CORPUS_LOOKUP');
export const PROCTORING_PROVIDER = Symbol('PROCTORING_PROVIDER');
export const ORIGINALITY_PROVIDER = Symbol('ORIGINALITY_PROVIDER');
/**
 * Supplied by this feature (`IntegrityGateAdapter`), consumed by 019 grading before it auto-grades.
 * Lives here so the dependency is inverted (Art. XII/XIV): grading depends on the port, not on us.
 */
export const INTEGRITY_GATE = Symbol('INTEGRITY_GATE');
