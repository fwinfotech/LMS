/**
 * Message-catalog type + key registry (FR-019/FR-022). MESSAGE_KEYS is the single source of truth
 * for every chrome string id; the default (`en`) catalog must define all of them, and the key-fallback
 * invariant guarantees a missing key in any other locale resolves to the `en` string (never a raw key).
 */

export const MESSAGE_KEYS = [
  // app shell / nav
  'app.name',
  'nav.myDay',
  'nav.board',
  'nav.table',
  'nav.timeline',
  'nav.calendar',
  'nav.insights',
  'nav.query',
  'nav.conflicts',
  'nav.members',
  'nav.openMenu',
  'nav.skipToContent',
  'action.help',
  // theme + locale controls
  'theme.label',
  'theme.light',
  'theme.dark',
  'theme.system',
  'locale.label',
  // common actions
  'action.create',
  'action.cancel',
  'action.save',
  'action.dismiss',
  'action.clearFilter',
  'action.retry',
  'action.next',
  'action.back',
  'action.skip',
  'action.done',
  'action.close',
  // board
  'board.addTask',
  'board.moveLeft',
  'board.moveRight',
  'status.open',
  'status.in_progress',
  'status.blocked',
  'status.done',
  // generic states
  'state.loading',
  'state.error',
  // drag announcements
  'dnd.pickup',
  'dnd.over',
  'dnd.dropped',
  'dnd.cancelled',
  'dnd.moveFailed',
  // empty states
  'empty.board.title',
  'empty.board.body',
  'empty.table.title',
  'empty.table.body',
  'empty.timeline.title',
  'empty.timeline.body',
  'empty.calendar.title',
  'empty.calendar.body',
  'empty.query.title',
  'empty.query.body',
  'empty.conflicts.title',
  'empty.conflicts.body',
  'empty.myDay.title',
  'empty.myDay.body',
  'empty.filtered.title',
  'empty.filtered.body',
  // onboarding
  'onboarding.title',
  'onboarding.step1.title',
  'onboarding.step1.body',
  'onboarding.step2.title',
  'onboarding.step2.body',
  'onboarding.step3.title',
  'onboarding.step3.body',
  'onboarding.reopen',
] as const;

export type MessageKey = (typeof MESSAGE_KEYS)[number];

/** A message catalog: every key maps to a localized string. The default locale defines all keys. */
export type Catalog = Record<MessageKey, string>;

/** A catalog that may omit keys (non-default locales fall back to the default). */
export type PartialCatalog = Partial<Catalog>;
