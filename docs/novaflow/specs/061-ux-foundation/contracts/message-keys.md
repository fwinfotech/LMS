# Contract — Message Catalog Keys (client artifact)

Chrome strings resolve from `@novaflow/i18n` by a stable key in `MESSAGE_KEYS`. The default locale
(`en`) defines every key (source of truth). Other locales may be partial; a missing key falls back to
the `en` string — NEVER a raw key or blank (key-fallback invariant). User-authored content is excluded
(shown verbatim, FR-024).

## Key groups
- **shell/nav**: `app.name`, `nav.myDay|board|table|timeline|calendar|insights|query|conflicts|members`,
  `nav.openMenu`, `nav.skipToContent`, `action.help`
- **theme/locale**: `theme.label|light|dark|system`, `locale.label`
- **actions**: `action.create|cancel|save|dismiss|clearFilter|retry|next|back|skip|done|close`
- **board**: `board.addTask|moveLeft|moveRight`, `status.open|in_progress|blocked|done`
- **states**: `state.loading|error`
- **drag announcements**: `dnd.pickup|over|dropped|cancelled|moveFailed` (`{target}` placeholder)
- **empty states**: `empty.{board|table|timeline|calendar|query|conflicts|myDay|filtered}.{title|body}`
- **onboarding**: `onboarding.title`, `onboarding.step{1..3}.{title|body}`, `onboarding.reopen`

## Bundled locales
- `en` — default, complete. `es` — partial (high-traffic chrome). `pseudo` — generated for testing.
