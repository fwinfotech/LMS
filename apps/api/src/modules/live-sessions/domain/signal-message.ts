/**
 * 043 — canonical signed message for an inbound conferencing-provider signal (FR-007, Art. V/XVIII).
 *
 * The webhook HMAC must authenticate not just the raw payload but the fields that drive DEDUP (`source`,
 * `externalId`), ROUTING/handling (`eventType`), and SECRET selection (`source`). Signing only
 * `<timestamp>.<body>` (the bare 028 form) leaves those unsigned, so an attacker who captured one valid
 * signature could replay it re-typed (e.g. `participant_left` → `recording_ready`), re-keyed
 * (`externalId` swapped to bypass the at-most-once dedup ledger), or re-sourced. We therefore feed
 * `verifyInbound` a canonical message that BINDS those fields to the body:
 *
 *   <source>.<externalId>.<eventType>.<rawBody>
 *
 * Because `verifyInbound`/`signPayload` already prepend `<timestamp>.` to whatever `body` they receive,
 * the bytes actually HMAC'd are `<timestamp>.<source>.<externalId>.<eventType>.<rawBody>` — the full
 * dedup key + routing + selected source, all under the signature. Signer and verifier MUST agree on this
 * exact construction; both sides go through this single helper.
 */
export const liveSignalCanonicalBody = (params: {
  source: string;
  externalId: string;
  eventType: string;
  rawBody: string;
}): string => `${params.source}.${params.externalId}.${params.eventType}.${params.rawBody}`;
