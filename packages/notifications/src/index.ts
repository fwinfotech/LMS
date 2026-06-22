export * from './outbox';
// 051: the routing brain (decide(), quiet-hours, digest, trace) is REUSED untouched.
export * from './rules';
// 051: the producer (graph activity → per-recipient notifications), the channel port + registry, and
// the digest combiner. These are the framework-agnostic domain modules the server layer composes.
export * from './channel';
export * from './digest';
export * from './producer';
