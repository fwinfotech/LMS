# Contract — the real `FileLinkPort` adapter + the evidence-pack `fileAccess` contribution

These are the two **owned-capability** contracts (build-order obligations): replacing
006's `FileLinkPort` stub, and populating 009's evidence-pack `fileAccess` seam. Both
consume the **unchanged** upstream interfaces (Article XI) — only a binding is
repointed and a section is composed.

---

## 1. `FileLinkPort` — real adapter (drop-in for 006's `UnavailableFileLinkAdapter`)

**Interface (UNCHANGED — `apps/api/src/chat/file-link.port.ts`):**

```ts
export interface FileLinkAccess {
  readonly renderable: boolean;  // the reference renders as a chat link (always true)
  readonly accessible: boolean;  // whether THIS viewer may open the file — decided by 010
}
export interface FileLinkPort {
  resolveAccess(fileRef: string, viewerKey: string): Promise<FileLinkAccess>;
}
export const FILE_LINK_PORT = Symbol('FILE_LINK_PORT');
```

**006's safe default (replaced):** `UnavailableFileLinkAdapter` →
`{ renderable: true, accessible: false }` for any input ("a chat link confers nothing
on its own — default-deny at the file owner"; documented "When 010 lands it REPLACES
the binding").

**010's real adapter — `FilesFileLinkAdapter` (provided here):**

| Input | Resolution |
|---|---|
| any `fileRef`, any `viewerKey` | `renderable: true` (a reference always renders — FR-028) |
| viewer holds a non-revoked grant ≥ VIEW on the file, file ACTIVE + current version scan-`PASSED` + not expired, same org | `accessible: true` (FR-028, US7-AS2) |
| viewer has **no** grant | `accessible: false` (default-deny at the owner — FR-028, US7-AS3) |
| viewer's grant was **revoked** | `accessible: false` (tracks the file's state — FR-029, US7-AS4) |
| file **expired/deleted** or **quarantined** | `accessible: false` (FR-029) |
| viewer from **another organization** | `accessible: false` (tenant isolation — FR-029, US7-AS5) |
| `fileRef` resolves to no such file | `accessible: false` |

The adapter resolves `fileRef` → a `File` id and `viewerKey` (chat's
`principal.resolvedIdentityKey`) → an `(account|guest, org)`, then defers the
`accessible` decision to the **shared `FilesAccessAuthorizer`** (the same logic the
serve path uses — one source of truth, R-B). The decision is made **here by the file
owner**, never by chat; **chat is unchanged** (it stores only `fileRef` and calls
`resolveAccess`, confirmed `chat.service.ts:501`).

**Binding repoint.** `ChatModule`'s provider
`{ provide: FILE_LINK_PORT, useClass: UnavailableFileLinkAdapter }` becomes
`{ provide: FILE_LINK_PORT, useClass: FilesFileLinkAdapter }` (importing `FilesModule`).
No interface change (Article XI).

**Drop-in contract test (the 006 `chat-file-link-port.spec.ts` shape, SC-009).** The
existing 006 unit test pins the stub contract (renderable:true, accessible:false). A
parallel test for the real adapter asserts: a granted viewer → `accessible:true` (and
can open via the file path); a non-granted viewer → `accessible:false`; a revoked /
expired / quarantined / cross-tenant viewer → `accessible:false` — for the **same**
ref, proving the real adapter is a drop-in replacement (renderable always; accessible
per the file's grants; default-deny at the owner).

---

## 2. Evidence-pack `fileAccess` contribution (009's present-but-empty seam → populated)

**009's seam (unchanged shape — `apps/api/src/audit/evidence-pack.service.ts:83`):**

```ts
// (3) The 010 / 012 seams — present-but-empty now; populate automatically
// when those features land, with NO pack reshape (FR-026).
fileAccess: [],
```

**010's contribution.** `file.*` actions emit through the **unchanged** `AuditRecorder`
(the live 009 hash-chained store) so each is hash-chained. The pack's `fileAccess`
section is composed from this feature's append-only **`FileAccessEvent`** rows for the
pack's session/meeting (tenant-scoped, redaction-aware), shaped parallel to the
`recording` section:

```jsonc
"fileAccess": [
  {
    "fileId": "uuid",
    "displayName": "intake-form.pdf",          // redacted to metadata-only for the support profile
    "events": [
      { "eventType": "UPLOADED | VIEWED | DOWNLOADED | ACCESS_GRANTED | ACCESS_REVOKED | QUARANTINED | EXPIRED | DELETED",
        "actor": { "type": "ACCOUNT|GUEST|SYSTEM", "accountId": "uuid|null", "guestId": "uuid|null" },
        "capability": "VIEW|DOWNLOAD|null",
        "versionSequence": 2,
        "createdAt": "..." }
    ]
  }
]
```

**No pack reshape** — the `fileAccess` field already exists; only its population is
added (the composer reads the `FileAccessEvent` rows for the session, exactly as it
reads `RecordingAccessEvent` for the `recording` section). The payloads carry facts
only — never file content (FR-027).

**Population test (SC-008).** A session that exchanged files (upload + view/download)
is composed into an evidence pack; the test confirms the `fileAccess` section is **no
longer empty** (reflects which files were exchanged and who accessed them) and the pack
**shape is unchanged** (the other sections — timeline, recording, consent, verification
— are untouched).
