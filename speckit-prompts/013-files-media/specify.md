Large learning assets — course videos, lesson PDFs, images, learner assignment uploads, and generated exports — can be uploaded, stored, and delivered to people securely and quickly, so that course authors and learners exchange files without the platform ever becoming a bottleneck or serving harmful content.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As an instructor, I want to upload a course asset (video, PDF, or image) directly to storage and reference it in my content, so that learners can later view or download it.
    Acceptance (Given/When/Then):
    - Given I have selected a file within the allowed size and type, When I request an upload, Then I receive a direct, time-limited way to send the file to storage without the file passing through the platform's main request path, and the asset starts in a not-yet-available state.
    - Given my upload finished and the asset passed the safety scan, When I view the asset, Then it is marked available and I can obtain a time-limited link to view or download it.
    - Given I choose a file whose declared type does not match its actual content, or whose size exceeds the limit, When I request the upload, Then the request is rejected with a clear, machine-readable reason and no asset is created.
- P2: As a learner, I want to download or stream a file I am permitted to access through a fast delivery network, so that playback and downloads are quick regardless of my location.
    Acceptance: Given an available asset I am authorized to access, When I request it, Then I receive a time-limited delivery link served from a content-delivery network rather than through the platform's main request path; Given the link has expired, When I retry, Then access is refused until I request a fresh link.
- P3: As a platform operator, I want every uploaded file scanned for malware before it can be served, with infected files quarantined, so that no harmful content reaches users.
    Acceptance: Given a newly uploaded file, When the safety scan runs, Then the asset stays unavailable until the scan reports clean; Given the scan reports infected, Then the asset is quarantined, never served, the uploader is informed, and the event is recorded.

Functional requirements:
- FR-001: The system MUST let an authorized person obtain a time-limited authorization to upload a single file directly to storage, recording the intended asset, owner, organization, declared type, and size before the bytes are sent.
- FR-002: The system MUST NOT route the bytes of large asset uploads or downloads through its main application request path.
- FR-003: The system MUST verify, after upload, that the file's actual content matches its declared type by inspecting the file's content signature, and MUST reject or quarantine files whose content does not match the declared type.
- FR-004: The system MUST enforce per-type maximum file sizes and an allow-list of permitted file types, rejecting any upload that violates either before an asset becomes available.
- FR-005: The system MUST keep every newly uploaded asset in a not-yet-available state until a malware/safety scan completes with a clean result.
- FR-006: The system MUST scan every uploaded file for malware asynchronously, off the main request path, and MUST quarantine any file that fails the scan so it can never be delivered.
- FR-007: The system MUST mark an asset available only after both the content-type verification and the safety scan have succeeded, and MUST make the scan and verification reliable and automatically retryable so a transient failure does not permanently block a clean file.
- FR-008: The system MUST issue time-limited delivery links for available assets to people authorized to access them, and MUST refuse delivery once a link has expired.
- FR-009: The system MUST ensure each asset belongs to exactly one organization and MUST never allow a person in one organization to read or write another organization's assets.
- FR-010: The system MUST treat repeated requests to register the same upload as safe, producing at most one stored asset for a given upload intent.
- FR-011: The system MUST allow an authorized owner to delete an asset, after which it is no longer delivered and is scheduled for removal from storage in line with the platform's retention behavior.
- FR-012: The system MUST record an asset's lifecycle state (pending upload, scanning, available, quarantined, deleted) and the outcome of each scan, and MUST notify the uploader when an upload is rejected or quarantined.
- FR-013: The system MUST be able to generate derived assets from an original — at minimum a thumbnail/preview image for visual files — as background work that does not delay the upload response. [NEEDS CLARIFICATION: which derived assets are required at launch — thumbnails only, or also video transcoding?]
- FR-014: The system MUST consent-gate any asset flow that captures or exposes a person's personal data (for example, learner assignment uploads), refusing the flow when the required consent is absent.
- [NEEDS CLARIFICATION: maximum file size per type and the full allow-list of permitted file types at launch.]
- [NEEDS CLARIFICATION: whether video must support adaptive-bitrate streaming and captions/subtitles at launch, or whether single-rendition delivery is acceptable for the first release.]

Key entities (plain-language business concepts, with key attributes/relationships):
- Media Asset: a stored file owned by one person within one organization; has a declared type, actual verified type, size, lifecycle state (pending, scanning, available, quarantined, deleted), and references to its original and any derived versions.
- Upload Authorization: a short-lived permission tied to a single intended asset, owner, and organization, allowing the file to be sent directly to storage once.
- Safety Scan Result: the outcome (clean, infected, error) of scanning an uploaded file, with timestamp; gates whether the asset may become available.
- Delivery Link: a short-lived, access-controlled reference that lets an authorized person view or download an available asset from the delivery network.
- Derived Asset: a generated version of an original (thumbnail/preview, or transcoded rendition) linked back to its source.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: A 1 GB file can be uploaded by a learner or instructor without the platform's main request path ever carrying the file's bytes (0 bytes proxied), in no more than 2 user actions (request authorization, then send the file).
- SC-002: 100% of files are unavailable for delivery until their safety scan completes clean; no file that fails the scan is ever delivered (0 infected files served).
- SC-003: 100% of uploads whose declared type does not match their actual content are rejected or quarantined before becoming available.
- SC-004: 99% of clean uploads under 200 MB become available within 5 minutes of the upload completing.
- SC-005: A delivery link grants access for no longer than its stated validity window (default 15 minutes) and 100% of expired links are refused.
- SC-006: 0 cross-organization asset accesses succeed across the full test suite.
- SC-007: Re-sending the same upload-registration request at least 3 times produces exactly 1 stored asset.
- SC-008: 95% of download/stream start requests for available assets return a usable delivery link within 1 second.

Assumptions:
- Assumes feature 001 (API platform) is already delivered (provides the typed error model, idempotency handling, rate limiting, pagination/versioning, and the audit-write contract).
- Assumes feature 003 (jobs & events foundation) is already delivered (provides reliable background processing, retries, dead-letter handling, and the outbox for state-change events).
- Assumes feature 009 (consent & compliance) is available for consent-gating personal-data uploads; where 009 is not yet present, personal-data flows default to the platform's consent behavior.
- Assumes a managed object-storage and content-delivery capability and a malware/safety-scan capability are available to the platform; exact providers are an implementation detail.
- Default delivery-link validity is 15 minutes and default safety-scan retry budget tolerates transient failures; open provider, size/type-limit, and video-streaming questions are flagged above as [NEEDS CLARIFICATION].

Implements MED, SEC; satisfies Articles VII, IX.
