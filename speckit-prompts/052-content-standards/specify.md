# 052-content-standards — Content Interoperability (SCORM / xAPI / LTI)

## Intent

Promote the deferred `999-content-standards` placeholder into a real, buildable slice. Let an
institution reuse its existing content library and external tool ecosystem inside Lumen: import and
play SCORM 1.2 / 2004 and xAPI packages, and launch external LTI 1.3 tools from a lesson — with
completion and score flowing back into native progress (016) and grades (017/019), so no content has
to be re-authored.

## Capabilities to build

- Import a SCORM 1.2 / 2004 package: validate the bundle at the boundary, parse its manifest, store
  assets via files & media (013), and expose its structure as a playable lesson content kind in a
  course (012).
- Play SCORM in a sandboxed runtime that exposes the SCORM run-time data model (cmi.*) and captures
  completion / success / score / suspend-data; persist a per-learner per-attempt session.
- Import + play an xAPI (Tin Can) package; capture xAPI statements into a per-tenant statement store
  (a learning record store), surfacing completion/score the same way.
- Launch external LTI 1.3 tools as the platform/consumer: OIDC third-party-initiated login, signed
  resource-link launch, optional deep linking to pick a resource, and receive grades via Assignment
  & Grade Services (AGS).
- Map standard completion/score onto native progress (mark the lesson complete via 016) and, for
  graded items (017), write the score back through grading (019) exactly once per attempt.
- Package storage / transcode handling: large package bytes never traverse the main request path;
  unpacking/validation happens off the request path; assets ride the 013 lifecycle (scan → available).

## Dependencies

- Extends 012 (lessons/content — adds standards-based content kinds beyond text/video/file/embed,
  which 012 explicitly deferred).
- Depends on 013 (files & media) for package upload, scan, storage, and time-limited delivery.
- Depends on 016 (progress) for completion write-back and 017/019 (assessments/grading) for score
  write-back.
- Depends on 006 (tenancy), 008 (auth), 003 (jobs/outbox) cross-cutting.

## Open questions

- Import-only vs. import + export (Lumen as an LTI provider to a parent LMS)? Default: consumer-only.
- SCORM 2004 sequencing & navigation (SN / IMS Simple Sequencing) full support vs. single-SCO/flat
  playback at launch?
- xAPI statement retention & whether the LRS is queryable by third parties or internal-only.
- AGS line-item binding: auto-create a gradebook item per launched tool, or require an instructor to
  bind the launch to an existing assessment item?
- Arch §16 packaging/transcode constraints — what transcoding (if any) applies to package media.
