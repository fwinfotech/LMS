/**
 * Presence awareness selectors (052) for the mobile read surface. Re-exports the SAME framework-
 * agnostic expiry/selection logic the web app uses (shared via @novaflow/presence) so neither platform
 * re-implements the server-clock expiry rule (Principle X — shared core, thin shells). The conflict +
 * presence REST methods themselves live on @novaflow/api-client, also shared across platforms.
 */
export {
  DEFAULT_EXPIRY_WINDOW_MS,
  DEFAULT_HEARTBEAT_MS,
  isExpired,
  selectActive,
  type ViewingPresence,
} from '@novaflow/presence';
