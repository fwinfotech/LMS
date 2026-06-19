# 035 — Entitlement Guard (source prompt)

Close the default-allow entitlement gap before billing (029) is wired.

Feature 008 introduced an entitlement check that defaults to allow until 029 fills it; feature 015
consults that default-allow port for enrollment and course-content access depends on the same decision.
Until 029 ships, every paid course is effectively free, with no interim guard, no feature flag, and no
alarm.

Deliver an interim safety guard:

1. **Single decision point:** one reusable entitlement decision consulted by both enrollment (015) and
   course-content access.
2. **Free vs paid marking:** only constrain resources marked paid-gated; never constrain free ones.
3. **Configurable fallback policy:** when no real provider is present, resolve as `allow` (today) or
   `deny paid-marked resources`; production posture recommended fail-closed.
4. **Honest denial:** in deny mode, refuse enrollment/access to paid-marked resources with a specific
   machine-readable reason and localized message — never silently allow, never grant-then-revoke.
5. **Observability:** emit one alarmable signal (count + structured log, no PII) each time the fallback
   grants a paid-marked resource, so mis-wiring is detected.
6. **Defer to real provider:** once 029 supplies a real entitlement provider, defer to it entirely with
   no change at call sites and no fallback grants.
7. **Tenant-scoped; no payment logic** — purchases/prices/entitlements stay owned by 029.

Depends on 008 (entitlement check) and 015 (access port); superseded by 029 (real resolver).

Open question: where the paid/free marking authoritatively lives prior to 029 (011 vs 029).
