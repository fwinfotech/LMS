# Quickstart — UX Foundation (061)

Validate the epic end-to-end (SC-001..SC-010).

## Run
```bash
# backend (existing app)
export TEST_DATABASE_URL="postgresql://<user>@localhost:5432/novaflow_test"
pnpm --filter @novaflow/sync-server dev
# web SPA
pnpm --filter @novaflow/web dev
```

## Manual checks
1. **Theme (SC-004/SC-010)**: use the theme select in the header → Light/Dark/Match system. The whole
   app re-themes instantly (no reload, no unstyled flash). Reload → the choice persists. In "Match
   system", change OS appearance → the app follows live.
2. **Responsive (SC-005)**: resize from desktop to ~320px. No horizontal scrollbar; the nav collapses
   behind the ☰ toggle and stacks; content reflows to one column.
3. **Drag-and-drop (SC-001/SC-002)**: drag a board card to another column (pointer). Then keyboard:
   focus a card, Space to grab, Arrow to move, Space to drop, Escape to cancel. A screen reader
   announces pickup / target / drop / cancel. A rejected drop reverts and shows a localized banner.
4. **a11y (SC-006)**: Tab through each view — visible focus everywhere, logical order, no trap. Tab at
   the top reveals "Skip to main content". Open the onboarding/help dialog — focus is trapped and
   returns to the trigger on close.
5. **i18n (SC-007)**: switch the language select to `es` / `pseudo`. Chrome strings change; dates/
   numbers reformat; missing keys fall back to English (no raw keys). User-authored titles are
   unchanged.
6. **Onboarding + empty states (SC-008/SC-009)**: a brand-new account sees the welcome tour once
   (advance / back / skip / done); it does not reappear; re-open it from the ? help button. Open any
   primary view with no matching nodes → a contextual empty state (not a blank panel); a query that
   matches nothing shows "no matches".

## Automated gate
```bash
pnpm turbo run typecheck lint build
pnpm --filter @novaflow/database db:push
pnpm exec vitest run --project unit --project integration --project invariants --no-file-parallelism
```
Named invariants: **DROP-SINGLE-TARGET**, **RANK-MONOTONIC**, preference-idempotence, i18n
key-fallback, token-name parity, onboarding-shown-once.
