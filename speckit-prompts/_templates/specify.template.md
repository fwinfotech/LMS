# `/speckit.specify` template (tech-AGNOSTIC)

Paste the prose into `/speckit.specify`. **No technology** — no framework, DB, HTTP status code, Zod,
JWT, value-object class name, or `@repo/*` reference. The DoD block already carries cross-cutting
requirements; describe only what is unique to this feature.

```
<One-line what & why — the business outcome, for a user/role.>

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a <role>, I want <capability>, so that <outcome>.
    Acceptance (Given/When/Then): ...
- P2: As a <role>, I want <…>, so that <…>.
- P3: ...

Functional requirements:
- FR-001: The system MUST <observable behavior — no tech, no status codes>.
- FR-002: The system MUST <…>.
- (mark ambiguities) [NEEDS CLARIFICATION: <question>]

Key entities (plain-language business concepts, with key attributes/relationships):
- <Concept>: <meaning; relates to …>

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: <e.g. a learner can enroll and reach the first lesson in ≤ 3 steps>.
- SC-002: <e.g. 95% of <action> complete within <N> seconds>.

Assumptions:
- Assumes <feature NNN> is already delivered (provides <capability>).
- <tech-agnostic defaults>; open questions as [NEEDS CLARIFICATION: …].

Implements <CAPABILITY-IDs>; satisfies Articles <…>.
```

**Lint before pasting:** no tech tokens (`403/409/JWT/Zod/Prisma/BullMQ/REST/endpoint/webhook` + VO
names); every SC has a number; no top-level headers beyond User stories / Functional requirements /
Key entities / Success criteria / Assumptions.
