Graded, certificate-bearing assessment needs trust controls. Today a learner can take an assessment (017), hand in a submission of typed answers and safety-scanned file uploads (018), and have it graded by an instructor (019) — but nothing watches *how* the attempt was taken or *whether the work is original*. Feature 018 explicitly scans files for malware (safety, not originality) and notes it has no integrity controls. This feature adds an Academic Integrity layer over graded assessments: attempt monitoring (proctoring), originality/similarity checking of text and file answers, and an integrity report the grader sees before finalizing a grade.

Capabilities to build:
- Per-assessment integrity policy: an instructor configures, per assessment, whether proctoring is required, whether originality checking runs, the similarity threshold that flags a submission, and whether a high-similarity or high-anomaly result blocks auto-grading until a human reviews it.
- Proctoring hooks behind a provider port: attempt monitoring during a take (e.g. lockdown of the take surface, periodic webcam/identity capture, focus/away signals) delivered by an external proctoring provider through a swappable adapter — never a hard dependency on one vendor.
- Attempt anomaly flags: the monitored signals are reduced to a small set of human-readable flags (left the assessment, multiple faces / no face, identity mismatch, copy/paste burst, abnormal timing) attached to the attempt.
- Originality / plagiarism scoring behind a provider port: each text answer and each safety-cleared file answer is sent to an originality provider adapter, which returns a similarity score and matched-source summary; runs asynchronously off the submit path.
- Integrity report on the submission: a single report per submission combining the originality scores per answer and the attempt anomaly flags, with an overall risk level, surfaced to the grader inside the grading view and never to the learner being graded.
- Grading interaction: where policy says so, a flagged submission is held from auto-grade and requires a human grader to acknowledge the report before finalizing.

Dependencies:
- 017 assessments — the assessment + attempt rules the policy attaches to.
- 018 submissions — the attempt, captured text answers, and safety-cleared file answers that are checked; the `SubmissionReceived` announcement that triggers originality checking off the request path.
- 019 grading — the grading view that surfaces the report and the auto-grade hold.
- 028 integrations / provider adapters — the swappable-provider-behind-a-port pattern (external connector, scoped credentials, idempotent async work) reused for proctoring and originality vendors.
- consent (DPDP) — webcam/biometric capture and sending answer content to an external originality service are personal-data flows that must be consent-gated and disclosed.

Open questions:
- Biometric/webcam capture is sensitive personal data under DPDP — is it allowed at all at launch, and on whose explicit consent (learner opt-in vs org-mandated with disclosure)?
- Does originality checking compare only against external sources, or also against a same-org corpus of prior learner submissions (peer-to-peer matching)?
- Is the integrity report ever visible to the learner (transparency / contest a flag), or grader-only?
- When a provider is unavailable, does the submission proceed ungated (fail-open) or block grading (fail-closed)?
