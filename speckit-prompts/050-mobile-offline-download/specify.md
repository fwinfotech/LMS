As a learner on intermittent connectivity, I want to download lessons and their media to my phone ahead of time, play and complete them fully offline, manage how much storage downloads use, and have my offline completions survive an app restart and sync back exactly once when I reconnect — so that patchy networks never cost me my place or my completed work.

This slice delivers the headline offline-learning value that feature 032 (mobile & offline) explicitly descoped. 032 shipped only the offline completion capture-and-sync core and left two gaps: (a) lesson/media download was never built, and (b) the offline completion queue is bound to a default in-memory store (the persistence port exists but "replace with AsyncStorage on device" was deferred, so the queue does not really survive a restart). This feature closes both, building on 013 (signed delivery links) and 016/034 (idempotent completion path). It is mobile-app heavy (apps/mobile) and adds no new server-side learning rule.

Capabilities to build:
- Signed-URL-based lesson/media download index: from an eligible lesson, assemble the set of content/media items needed for offline playback, each fetched through the platform's short-lived access-controlled delivery links (013) — no permanent or unprotected URLs.
- On-device persistence: a download manager + file storage that saves items, tracks per-item and per-lesson state (not started / downloading+progress / available offline / failed), and never marks a partial download available offline.
- Storage/space management: show per-download and total size; let the learner remove a download and reclaim space; detect insufficient space; eviction policy TBD.
- Offline playback: open and complete a downloaded lesson, including playing downloaded media, with the device fully disconnected and zero network calls.
- Persist the offline completion store to the device: bind the existing 032 persistence port to real on-device storage so captured completions survive a restart (currently in-memory only).
- Sync on reconnect through the idempotent completion path (016/034): replay persisted completions, dedupe one-per-lesson, retain failed sends for retry, treat already-recorded as success. Server-authoritative, first-capture-wins on device (carried from 032).

Dependencies: extends 032; uses 013 (signed delivery URLs), 016 + 034 (idempotent completion sync), 011/012 (lessons/content), 015 (enrollment/access).

Open questions:
- Storage eviction: auto-evict least-recently-used/oldest downloads when space is tight, or only ever prompt the learner?
- Sign-out: clear all downloads and the offline queue immediately, or retain unsynced completions for the same learner's next sign-in?
- Offline revalidation window: may downloaded content play offline indefinitely, or must the learner reconnect within a bounded window to revalidate?

Implements MOBILE-OFFLINE; satisfies Articles IV, X, XV, XIX.
