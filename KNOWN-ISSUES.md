# Known issues

Things we know are wrong or unfinished. Each was observed on a local `pnpm demo` run. For security
reports, see [SECURITY.md](SECURITY.md).

## Web and admin apps

- **Reloading the page signs you out.** The access token lives only in memory and the apps do not
  restore a session from the stored refresh token on load. Navigate inside the app instead of
  reloading. A fix has to respect refresh-token rotation and reuse detection: two refreshes racing on
  startup would revoke the session family.
- **Sign-in asks for an organization id, not a handle.** The form is labelled for an org handle, but
  the API accepts only the organization's id. `pnpm demo` pre-fills the demo organization; a malformed
  value returns a validation error.

## API and worker

- **`pnpm --filter @repo/api dev` does not start.** ts-node cannot resolve the API's extensionless ESM
  imports. Build and run the compiled API instead (`pnpm turbo run build --filter=@repo/api...`, then
  `pnpm --filter @repo/api start`), which is what `pnpm demo` does.
- **Some outbox events stay pending.** Events with no registered subscriber (for example
  `AccountRegistered`, `CourseCreated`, `LessonCompleted`) are never claimed, by design since each
  relay claims only the event types it owns, so they accumulate in `outbox_event` with status
  `pending`. They need either a subscriber or a retention sweep.
- **Search and notifications need their own worker processes.** The catalog stays empty unless a worker
  runs with `WORKER_MODE=search-indexer`; notifications need `WORKER_MODE=notifications`. `pnpm demo`
  starts both alongside the outbox relay.
