# 999 — Content standards (SCORM / xAPI / LTI) · STD · DEFERRED

**Status: deferred placeholder — not built now.** Recorded so the omission is explicit rather than
silent, per the verification's "no silent caps" rule.

## What it would cover
- **SCORM 1.2 / 2004** and **xAPI (Tin Can)** content-package **import** (and possibly export):
  ingest a packaged course/module, map its structure to Lumen courses/lessons (011/012), store its
  assets via files & media (013), and record interactions/results into progress (016) and, where
  applicable, grading (019).
- **LTI 1.3** tool **launch/consumption** (and optionally provider): allow Lumen to launch external
  LTI tools from a lesson and receive grade/score callbacks, and/or expose Lumen as an LTI tool to a
  parent LMS — with OIDC launch, deep linking, and AGS (Assignment & Grade Services).

## Why deferred
- Not in the architecture document's goals, domain, or use cases; it is a known institutional-buyer
  requirement but not part of the committed scope. The source architecture §16 (files/media) may
  further constrain packaging/transcode decisions.

## Likely future shape (when promoted to a real feature)
- New `content-standards` module behind import/launch **ports**; external packages and LTI payloads
  validated with **Zod** at the boundary (Art. XVIII); launches/results recorded via the existing
  outbox/events (Art. XIV); strict tenant scoping (Art. IV).
- Likely **depends on** 012 (lessons & content), 013 (files & media), and 016 (progress tracking) —
  plus 011 (courses), 017 (assessments) and 019 (grading) for AGS / score write-back.

## Action for adjacent slices now
- The `012-lessons-content` and `013-files-media` plans should carry a **[NEEDS CLARIFICATION]**
  noting that content-packaging/interoperability (SCORM/xAPI/LTI) is deferred and must not be assumed
  by their data models — pending confirmation of arch §16 specifics and buyer demand.

To promote: convert this placeholder into `999-content-standards/{specify.md,plan.md}`, renumber into
the roadmap (e.g. an M2/M5 slot), and add `STD` to the capability register.
