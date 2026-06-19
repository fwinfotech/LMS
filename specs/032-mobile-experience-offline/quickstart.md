# Quickstart: Mobile Experience & Offline Learning

**Feature ID:** `032-mobile-experience-offline`

## What shipped

`apps/mobile` (bare React Native, New Arch) with:
- Home / Course / Certificates screens over `@repo/ui-native` + `@repo/design-tokens`, native-stack
  navigation.
- A pure, tested **offline progress capture-and-sync core**: mark lessons complete offline, queue them
  on-device (surviving restarts), and replay them idempotently into feature 016 on reconnect with no loss
  and no duplication.

Files:
- Sync core: `apps/mobile/src/offline/sync.ts` (+ `sync.test.ts`)
- Persistence: `apps/mobile/src/offline/store.ts`
- Provider/hook: `apps/mobile/src/offline/use-offline-progress.tsx`
- HTTP sender: `apps/mobile/src/lib/api.ts`
- Screens: `apps/mobile/src/screens/{home,course,certificates}.tsx`
- Navigation: `apps/mobile/src/navigation.tsx`

## Run the offline-sync tests (no device needed)

```sh
pnpm --filter @repo/mobile vitest run src/offline/sync.test.ts
# or the whole mobile package
pnpm --filter @repo/mobile test
```

Expect 6 passing tests asserting: dedupe keeps the earliest capture; enqueue is idempotent; NO DUPLICATION
(drains once); NO LOSS (failed sends retained); a thrown send is retained (never crashes); convergence (a
second replay is a no-op).

## Demo the offline flow (the logic, in code)

```ts
import { enqueue, replay } from './apps/mobile/src/offline/sync';

let q = [];
q = enqueue(q, { courseId: 'c1', lessonId: 'l1', capturedAt: 1 });
q = enqueue(q, { courseId: 'c1', lessonId: 'l1', capturedAt: 2 }); // double-tap → still one
q = enqueue(q, { courseId: 'c1', lessonId: 'l2', capturedAt: 3 });

// First reconnect: server accepts everything → queue drains, no duplicates.
const a = await replay(q, async () => true);          // { synced: 2, remaining: [] }
// Re-run after success: convergent no-op.
const b = await replay(a.remaining, async () => true); // { synced: 0, remaining: [] }
// Flaky link: l2 fails → retained for next time, l1 still syncs.
const cc = await replay(q, async (it) => it.lessonId === 'l1'); // remaining: [l2]
```

## Demo on device (manual)

1. Open the app, go Home → tap a course → Course screen.
2. With the network off, tap **Mark complete** on a lesson — it turns green "Completed (queued)" instantly;
   the progress bar advances. The completion is persisted under `lumen.offline.completions`.
3. Restart the app — the lesson is still shown queued (the queue rehydrates on mount).
4. Restore connectivity and trigger a sync — the queued completion replays to
   `POST /v1/courses/:id/lessons/:lid/complete` with the completion key as the `Idempotency-Key`; it drains
   from the queue. A second sync changes nothing.

> Note: native run requires a provisioned RN dev machine (see `apps/mobile` setup from features 005/033).
> Device push, lesson/media download, secure-store tokens, and the min-client gate are documented
> follow-ups and are not part of this slice.
