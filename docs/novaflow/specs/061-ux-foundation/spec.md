# Feature Specification: UX Foundation — Drag-and-Drop, Design System, a11y/i18n, Onboarding

**Feature Branch**: `061-ux-foundation`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Epic 061 — Bucket-1b UX polish. Replace arrow-button board moves with real drag-and-drop;
replace the single hard-coded dark inline-style token object with a themeable design system (light/dark
toggle) and a responsive layout (today the layout is fixed-pixel, desktop-only); run an accessibility
audit pass to a stated bar; add internationalization (none today); add a first-run onboarding flow and
global empty states (none today).

---

## Context & Current State *(informative)*

NovaFlow is graph-native: every task, doc, goal, person, and dependency is a **node**, and relationships
are **edges**. The web shell (`apps/web`) today styles everything with one frozen dark token object
(`apps/web/src/theme.ts` — `theme.bg = '#0f1115'`, etc.), moves board cards between columns with arrow
buttons (`apps/web/src/components/board-actions.ts`, `board-view.tsx`), assumes a desktop viewport with
fixed pixel widths, ships only hard-coded English strings, and drops a new or empty user straight into a
blank screen with no first-run guidance. This epic is **pure client surface**: it changes how existing
node/edge data is presented and manipulated, not what data exists or what the server authorizes.

This spec adds **no new persisted server entity**. Where user choices must survive a reload (theme,
language, "onboarding seen"), they are modeled as attributes on an existing node — the per-account
**preference subgraph** — so they obey the same workspace-isolation, RBAC, and audit rules as any other
node, with no schema change.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Drag a task across a board, list, or calendar (Priority: P1)

A team member opens a board of task nodes grouped by status. They grab a card with mouse, touch, or
keyboard and drop it into another column; the task's status changes and the move is reflected for every
collaborator in real time. The same gesture reorders cards within a column and moves items between
ordered lists and calendar days.

**Why this priority**: Direct manipulation is the headline UX gap (arrow buttons are the current state)
and the most-used daily interaction. It is the largest single uplift to perceived product quality and is
demonstrable on its own — board, list, and calendar are already rendered; only the move gesture changes.

**Independent Test**: Load a board with cards in two columns; drag a card from "Open" to "In progress"
(and via keyboard: focus card, press the grab key, arrow to the target, press drop); confirm the card
renders in the new column, the status attribute updates, the change persists across reload, and a second
session sees the move.

**Acceptance Scenarios**:

1. **Given** a board with a task in the "Open" column, **When** the user drags the card and drops it on
   the "In progress" column, **Then** the card appears under "In progress", the task node's status
   attribute becomes `in_progress`, and the change persists through the existing collaborative-write path.
2. **Given** a card mid-drag, **When** the user releases it over an invalid target (outside any drop
   zone), **Then** the card animates back to its origin and no status change is written.
3. **Given** a card with keyboard focus, **When** the user presses the grab key, moves with arrow keys to
   another column, and presses the drop key, **Then** the move completes identically to a mouse drop and a
   screen reader announces the pickup, the target column, and the completed drop.
4. **Given** two collaborators on the same board, **When** one drags a card to a new column, **Then** the
   other's board reflects the new column without a manual refresh, with no duplicate card.
5. **Given** an ordered list or a calendar grid, **When** the user drags an item to a new position or a
   different day, **Then** the item's order/date attribute updates and persists.
6. **Given** a drop whose write is rejected by the server (e.g., permission or validation error), **When**
   the rejection returns, **Then** the card reverts to its pre-drag position and an inline error banner
   states the typed reason (never a blank screen, never a silent loss).

---

### User Story 2 - Switch theme and use NovaFlow at any screen size (Priority: P1)

A user toggles between light and dark themes (and "match system"); the entire app re-themes instantly and
the choice is remembered next visit. The same user opens NovaFlow on a narrow window or a phone-width
viewport and gets a usable, reflowed layout instead of a clipped desktop-only page.

**Why this priority**: Theming and responsiveness require a single shared design-token + layout
foundation. Establishing it first is what lets every other story (and every future feature) stop writing
ad-hoc inline styles. It is the structural backbone of the epic.

**Independent Test**: Toggle the theme control; confirm background, surface, text, and accent colors all
change coherently and the choice survives a reload. Resize the viewport from desktop to phone width;
confirm no horizontal scrollbar appears, navigation collapses to a compact form, and primary content
reflows to a single readable column.

**Acceptance Scenarios**:

1. **Given** the app in dark theme, **When** the user selects "Light", **Then** all surfaces, text, and
   accents switch to the light palette with no unstyled or mismatched element, and the selection persists
   across reload.
2. **Given** the theme set to "Match system", **When** the OS appearance changes, **Then** the app follows
   it without a reload.
3. **Given** a phone-width viewport, **When** the user opens any primary view (board, table, timeline,
   calendar, inspector), **Then** content reflows to fit with no horizontal overflow and all controls
   remain reachable.
4. **Given** the design system in place, **When** a component renders a color, spacing, radius, or type
   value, **Then** it reads it from a named design token, not a literal hex/pixel value.
5. **Given** either theme, **When** body text and interactive controls are rendered, **Then** their
   foreground/background pairs meet the stated contrast bar (WCAG 2.1 AA: 4.5:1 normal text, 3:1 large
   text and UI components).

---

### User Story 3 - Use NovaFlow with assistive technology (a11y audit pass) (Priority: P2)

A keyboard-only user and a screen-reader user complete the core journeys — navigate the shell, open and
edit a node, move a card on a board, run a query, resolve a conflict card — without a mouse and with every
control announced and operable.

**Why this priority**: Accessibility is a quality bar layered on top of the design system and DnD. It
depends on Stories 1–2 existing (themeable, focusable components) but is independently testable against an
audit checklist and is required before the surface can be called shippable.

**Independent Test**: Tab through each primary view start-to-finish; confirm visible focus on every
interactive element, logical focus order, no keyboard trap, working skip-to-content, and that a screen
reader announces the role, name, and state of controls. Run an automated a11y scan on each primary view
and confirm zero critical/serious violations.

**Acceptance Scenarios**:

1. **Given** any primary view, **When** the user navigates by keyboard only, **Then** every interactive
   element is reachable and operable, focus is always visible, focus order is logical, and there is no
   keyboard trap.
2. **Given** a modal or drawer (node inspector, conflict card, onboarding), **When** it opens, **Then**
   focus moves into it, is trapped within it while open, and returns to the trigger on close.
3. **Given** a screen reader, **When** the user encounters a control or status, **Then** its role, name,
   and state are announced; icon-only buttons expose an accessible name; live regions announce async
   results (save, sync, drag drop, error).
4. **Given** an automated accessibility scan, **When** it runs against each primary view, **Then** it
   reports zero critical or serious violations.
5. **Given** the top of any page, **When** a keyboard user first tabs, **Then** a "skip to main content"
   affordance is offered before the navigation.

---

### User Story 4 - Use NovaFlow in another language (internationalization) (Priority: P2)

A user selects a language; all interface chrome (labels, buttons, menus, empty states, onboarding,
errors) renders in that language. Dates, times, and numbers format per the chosen locale. A user-authored
node title is shown verbatim regardless of locale.

**Why this priority**: i18n is independently valuable and testable but lower urgency than direct
manipulation and theming for the initial audience. It must land structurally early enough that new strings
are authored translatably, hence P2.

**Independent Test**: Switch the language control to a second bundled locale (including a
right-to-left/pseudo-locale check); confirm interface strings change, dates/numbers reformat to the
locale, layout mirrors for RTL, the choice persists across reload, and user-entered content is unchanged.

**Acceptance Scenarios**:

1. **Given** the app in the default locale, **When** the user selects a second bundled locale, **Then**
   all interface chrome renders from that locale's message catalog and the choice persists across reload.
2. **Given** a selected locale, **When** a date, time, relative time, or number is displayed, **Then** it
   is formatted per that locale's conventions.
3. **Given** any locale, **When** a user-authored node title or comment is displayed, **Then** it is shown
   verbatim and never machine-translated.
4. **Given** a string missing from the active catalog, **When** it is rendered, **Then** it falls back to
   the default-locale string (never a raw key, never a blank).
5. **Given** a right-to-left locale (or pseudo-locale), **When** any primary view renders, **Then** layout
   direction mirrors correctly and no text is clipped or overlapping.

---

### User Story 5 - First-run onboarding and empty states (Priority: P3)

A brand-new user (or a user with an empty workspace/view) is guided rather than dropped onto a blank
screen: a dismissible first-run flow orients them and a contextual empty state on every primary surface
explains what the surface is for and offers the primary action to fill it.

**Why this priority**: High polish-per-effort but lowest blast radius — it does not block other work and
is meaningful only once the surfaces it decorates exist. Naturally last.

**Independent Test**: Sign in as an account that has never completed onboarding; confirm the first-run
flow appears, can be advanced and dismissed, and does not reappear after completion. Open each primary
view with no matching nodes; confirm a contextual empty state with an explanation and a primary action
renders instead of a blank panel.

**Acceptance Scenarios**:

1. **Given** an account that has not completed onboarding, **When** they enter the app, **Then** a
   first-run flow appears, is keyboard- and screen-reader-operable, and can be advanced, skipped, and
   dismissed.
2. **Given** a user who completed or dismissed onboarding, **When** they return, **Then** the flow does
   not reappear (the completion is remembered per account), and they can re-open it from a help affordance.
3. **Given** a primary view (board, table, timeline, calendar, query console, conflict inbox) with no
   matching nodes, **When** it renders, **Then** a contextual empty state explains the surface and offers
   the primary action to populate it — never a bare blank area.
4. **Given** an empty state with a primary action, **When** the user activates it, **Then** the relevant
   create/import/clear-filter flow starts.
5. **Given** a filter or search that returns nothing, **When** results are empty, **Then** the empty state
   distinguishes "no data yet" from "no matches for this filter" and offers "clear filter".

---

### Edge Cases

- **Drag interrupted by reconnect/conflict**: a card is mid-drag when the realtime channel drops or a
  remote edit lands on the same card — on drop, the local move replays through the idempotent write path
  to exactly one effect, and a concurrent remote status change surfaces through the existing conflict-card
  path rather than being silently overwritten.
- **Drag rejected by server (RBAC/validation)**: the optimistic move reverts to origin and a typed,
  localized error banner appears; the board never shows the card in two places.
- **Theme/locale preference write fails**: the choice still applies for the current session
  (client-applied immediately); persistence retries idempotently and the UI surfaces a non-blocking
  notice if it cannot save.
- **Workspace switch**: switching workspace purges cached data per the isolation rule; theme/locale are
  per-account and survive the switch, while any workspace-scoped empty-state copy re-resolves.
- **Reduced motion / no pointer**: users who prefer reduced motion get no drag/transition animation;
  users with no pointer (keyboard/switch only) can perform every drag via the keyboard alternative.
- **Untranslated string / unsupported locale**: falls back to the default locale, never a raw message key.
- **Very long localized strings (e.g., German)**: controls wrap or truncate gracefully without breaking
  layout or hiding the accessible name.
- **Tiny viewport (320px)**: layout remains usable with no horizontal scroll and no overlapping controls.
- **Empty state under active filter**: distinguishes empty-dataset from empty-filter-result and offers the
  correct primary action.

---

## Requirements *(mandatory)*

### Functional Requirements

#### Drag-and-drop (US1)

- **FR-001**: Users MUST be able to move a node card between board columns by a continuous drag gesture
  (pointer or touch), and the drop MUST update the node's grouping attribute (e.g., status).
- **FR-002**: Users MUST be able to reorder node cards within a board column, items within an ordered
  list, and items across calendar days by drag, updating the relevant order/date attribute.
- **FR-003**: Every drag interaction MUST have a complete keyboard-only equivalent (grab, move,
  drop, cancel) producing identical results.
- **FR-004**: Drops MUST write through the existing collaborative/idempotent write path so a retried or
  replayed move produces exactly one effect, and concurrent edits route through the existing conflict path
  rather than silent overwrite.
- **FR-005**: A drag MUST optimistically reflect the move, and on a rejected or failed write MUST revert
  the card to its origin and surface a typed, localized error banner — never a blank screen, never a
  card shown in two places.
- **FR-006**: Drag interactions MUST announce pickup, current drop target, drop, and cancel to assistive
  technology via a live region, and MUST honor a reduced-motion preference (no transition animation).
- **FR-007**: The legacy arrow-button move affordance MUST be removed (or retained only as the
  keyboard-equivalent control), with no regression to existing board behavior.

#### Design system, theming & responsive layout (US2)

- **FR-008**: The app MUST expose a named design-token set (color, spacing, radius, typography, elevation,
  z-index) as the single source of style values; components MUST consume tokens, not literals.
- **FR-009**: The system MUST provide at least light and dark themes plus a "match system" mode; switching
  re-themes the entire app without reload and with no unstyled element.
- **FR-010**: The theme choice MUST persist per account across reload and across workspace switch.
- **FR-011**: The layout MUST be responsive from a small-phone viewport (≈320px) up to desktop with no
  horizontal overflow; navigation MUST collapse to a compact form on narrow viewports and primary content
  MUST reflow to a single readable column.
- **FR-012**: Token-driven foreground/background pairs MUST meet WCAG 2.1 AA contrast (4.5:1 normal text,
  3:1 large text and UI components) in every shipped theme.
- **FR-013**: The design-token and primitive layer MUST live in a shared, framework-agnostic location so
  web (and future mobile) consume one source, per the shared-core principle.

#### Accessibility (US3)

- **FR-014**: Every interactive element across all primary views MUST be keyboard-reachable and operable,
  with a visible focus indicator, logical focus order, and no keyboard trap.
- **FR-015**: Modals, drawers, and the onboarding flow MUST trap focus while open and restore focus to the
  trigger on close.
- **FR-016**: Every control MUST expose an accessible role and name (icon-only buttons included); async
  outcomes (save, sync, drag result, error) MUST be announced via live regions.
- **FR-017**: Each primary view MUST pass an automated accessibility scan with zero critical/serious
  violations, enforced by a test.
- **FR-018**: A "skip to main content" affordance MUST be available to keyboard users ahead of navigation.

#### Internationalization (US4)

- **FR-019**: All user-facing interface strings MUST be sourced from message catalogs; no hard-coded
  display strings remain in components.
- **FR-020**: Users MUST be able to select a language; the choice MUST persist per account across reload.
- **FR-021**: Dates, times, relative times, and numbers MUST format per the active locale.
- **FR-022**: A missing catalog entry MUST fall back to the default-locale string, never a raw key or a
  blank; the system MUST ship at least the default locale plus one additional locale and a pseudo-locale
  for testing.
- **FR-023**: Layout MUST support right-to-left direction without clipping or overlap.
- **FR-024**: User-authored content (node titles, comments, doc bodies) MUST be displayed verbatim and
  never machine-translated.

#### Onboarding & empty states (US5)

- **FR-025**: A first-run onboarding flow MUST appear for an account that has not completed it, be
  keyboard- and screen-reader-operable and localized, and be advanceable, skippable, and dismissible.
- **FR-026**: Onboarding completion/dismissal MUST be remembered per account so it does not reappear, and
  MUST be re-openable from a persistent help affordance.
- **FR-027**: Every primary view MUST render a contextual, localized empty state (explanation + primary
  action) instead of a blank panel when it has no matching nodes.
- **FR-028**: Empty states MUST distinguish "no data yet" from "no matches for current filter/search" and
  offer the appropriate primary action (create/import vs. clear filter).

#### Cross-cutting (preference persistence)

- **FR-029**: Theme, language, and onboarding-seen preferences MUST be stored as attributes on the
  per-account preference node (an existing node type, no new table), obeying workspace isolation, RBAC,
  and append-only audit; writes MUST be idempotent and apply client-side immediately even if persistence
  is briefly unavailable.
- **FR-030**: No primary view may blank-screen on an error in any of these flows; errors render an inline
  banner or boundary with a typed, localized message.

### Key Entities *(node/edge types)*

- **Account preference node** *(existing node type; no schema change)*: a per-account node in the user's
  preference subgraph holding interface preference attributes — `themeMode` (light | dark | system),
  `locale`, `onboardingCompleted` (and version). Workspace-scoped and RBAC-governed like any node; edits
  are append-only-audited.
- **Board/list/calendar node card** *(existing task/node)*: the draggable unit. Its grouping attribute
  (status), order attribute (rank within column/list), and date attribute (calendar placement) are what a
  drop mutates. No new entity — DnD manipulates existing node attributes.
- **Design token set** *(client artifact, not persisted graph data)*: the named style values consumed by
  all components; theme variants map the same token names to different values.
- **Message catalog** *(client artifact, not persisted graph data)*: per-locale interface strings with a
  default-locale fallback; excludes user-authored content.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of board status moves, list reorders, and calendar moves are achievable by drag
  (pointer, touch) and by an equivalent keyboard sequence; the legacy arrow-only move path is gone.
- **SC-002**: A drag-and-drop status move completes optimistically and reflects to a second collaborator's
  session within 2 seconds with no duplicate card, and a rejected drop reverts within the same gesture.
- **SC-003**: 100% of shipped components read style values from named design tokens; an automated check
  finds zero raw hex colors or fixed-pixel layout literals in component style props.
- **SC-004**: Switching theme re-themes the entire app with zero unstyled elements, persists across
  reload, and every shipped theme passes a WCAG 2.1 AA contrast check on all token text/UI pairs.
- **SC-005**: Every primary view is usable with no horizontal scroll from 320px to ≥1280px viewport width.
- **SC-006**: Each primary view passes an automated accessibility scan with zero critical/serious
  violations, and all core journeys are completable keyboard-only with visible focus throughout.
- **SC-007**: 100% of interface strings resolve from a message catalog; switching to the second bundled
  locale changes all chrome, reformats dates/numbers, and leaves user content unchanged; missing keys
  fall back to default-locale rather than showing a raw key (0 raw keys visible).
- **SC-008**: A new account sees the onboarding flow exactly once (it does not reappear after
  completion/dismissal) and can re-open it on demand.
- **SC-009**: 100% of primary views render a contextual empty state (never a bare blank panel) when they
  have no matching nodes, correctly distinguishing empty-dataset from empty-filter-result.
- **SC-010**: Theme, language, and onboarding-seen preferences survive reload and workspace switch, and a
  transient persistence failure never blocks the user from continuing in their chosen state.

---

## Assumptions

- This epic is **client-surface only**: it adds no new server route or table. User preferences persist as
  attributes on the existing per-account preference node via the existing node-write path; if that node
  type does not yet exist, creating it is in scope but it remains a node (no schema change).
- The server stays the **sole authority**: theme/locale/onboarding drive only UI affordances; drops are
  authorized server-side and a rejected drop reverts client-side. The dev-header auth stand-in is unchanged.
- The accessibility bar is **WCAG 2.1 AA**; automated scanning gates "critical/serious" violations, and
  manual keyboard/screen-reader checks cover the core journeys. Full WCAG AAA and a formal third-party
  audit are out of scope for v1.
- Initial localization ships the **default locale (English), one additional locale, and a pseudo-locale**
  for testing; full professional translation of all locales is out of scope for v1. RTL support is
  structural (layout mirrors) even if no RTL locale ships translated content.
- The design-token + primitive layer lives in a **shared, framework-agnostic package** so web and future
  mobile consume one source; the concrete styling mechanism is a planning (HOW) decision, not specified here.
- Drag-and-drop reuses the **existing collaborative/idempotent write path** and the **existing
  conflict-card flow**; this epic does not introduce a new sync or conflict mechanism.
- "Primary views" means: board, table, timeline, calendar, node inspector, query console, conflict inbox,
  my-day, and the app shell/navigation — the surfaces already present in `apps/web/src/components`.
- Mobile (`apps/mobile`) consumes the shared token/i18n core where practical; full RN screen parity for
  every story is out of scope for this epic and tracked separately.
