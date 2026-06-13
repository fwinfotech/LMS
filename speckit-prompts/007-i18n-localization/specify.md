People use Lumen in the language and regional conventions they understand best: interface text appears in a chosen language, dates and times show in each person's own timezone, and money and numbers follow regional formatting — so the platform feels native to learners, instructors, and administrators across India and beyond.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want the interface to appear in my preferred language, so that I can navigate and learn without a language barrier.
    Acceptance (Given/When/Then):
    - Given English and Hindi are available languages, when I choose Hindi as my preferred language, then all interface text I encounter is shown in Hindi and my choice is remembered on my next visit.
    - Given I have not chosen a language, when I first arrive, then the system selects a sensible default based on what my device/connection indicates, falling back to English when nothing is indicated.
    - Given a piece of interface text has no translation in my chosen language, when that text is shown, then the system falls back to English for that text rather than showing a blank or a raw code.
- P2: As any user, I want dates, times, and deadlines shown in my own timezone, so that I never miss or misread a deadline.
    Acceptance (Given/When/Then):
    - Given a deadline was recorded centrally, when I view it, then it is displayed in my own timezone with the correct local date and time.
    - Given two users in different timezones view the same deadline, when each views it, then each sees the same instant expressed correctly for their own timezone.
- P3: As any user, I want amounts and numbers formatted for my region, so that prices and figures read naturally.
    Acceptance (Given/When/Then):
    - Given my region uses Indian conventions, when an amount is shown, then it appears in Indian Rupees with the regional grouping of digits.
    - Given a large number is displayed, when I view it, then digit grouping and the decimal mark follow my region's conventions.

Functional requirements:
- FR-001: The system MUST let each person select a preferred language from the set of available languages, and MUST remember that choice for future visits.
- FR-002: The system MUST offer English and Hindi as available languages at launch, and MUST be structured so additional regional languages can be added later without redesign. [NEEDS CLARIFICATION: which regional languages, and in what order, are next after Hindi?]
- FR-003: The system MUST determine a person's effective language by preferring their explicit choice, then their saved profile preference, then the preference their device/connection indicates, then a platform default of English.
- FR-004: The system MUST present interface text in the effective language wherever text is shown to that person.
- FR-005: When a translation is missing for the effective language, the system MUST fall back to English for that item and MUST NOT display a blank, a placeholder code, or an error.
- FR-006: The system MUST record all points in time in a single universal reference and MUST present them in each person's own timezone.
- FR-007: The system MUST determine a person's effective timezone from their saved preference, then what their device/connection indicates, then a platform default. [NEEDS CLARIFICATION: what is the platform default timezone — India Standard Time, or organization-configured?]
- FR-008: The system MUST format currency amounts and numbers according to the person's region, defaulting to Indian Rupees and Indian number conventions.
- FR-009: The system MUST publish the list of available languages (and their human-readable names) so every part of the platform offers a consistent set of choices.
- FR-010: The system MUST apply the same language, timezone, and regional formatting consistently across the learner-facing, instructor-facing, administrator-facing, and mobile surfaces.
- FR-011: The system MUST allow a person to change their language and regional preferences at any time, with the change taking effect on their next viewed content.
- FR-012: The system MUST keep the meaning of recorded data unchanged regardless of how it is displayed, so that switching language or region never alters the underlying value of a deadline, amount, or record.
- FR-013: The system SHOULD accommodate languages that read right-to-left when such a language is later added. [NEEDS CLARIFICATION: is any right-to-left language in scope for an early release?]

Key entities (plain-language business concepts, with key attributes/relationships):
- Available Language: a language the platform can present, with a code and a human-readable display name; the set is centrally defined and offered everywhere.
- Translation Catalog: the collection of interface text translated for an available language; shared across all surfaces; English serves as the fallback source.
- Locale Preference: a person's chosen language and region; relates to one person; resolved against fallbacks when unset.
- Timezone Preference: a person's chosen timezone used to render every point in time; relates to one person.
- Regional Format Profile: the conventions (currency, digit grouping, decimal mark, date/time presentation) applied for a person's region; defaults to Indian conventions.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: A person can switch the interface between English and Hindi in 2 steps or fewer, and 100% of visible interface text updates to the chosen language on the next screen they view.
- SC-002: When a translation is missing, 100% of such items fall back to readable English text and 0 raw codes or blank labels are shown.
- SC-003: For any recorded deadline, the local date and time shown to a user matches their own timezone with 0 instances of off-by-one-day or wrong-hour errors across the 2 launch languages.
- SC-004: 100% of currency amounts are shown in Indian Rupees with correct Indian digit grouping by default.
- SC-005: A returning person sees their previously chosen language and region applied automatically on at least 99% of visits without re-selecting.
- SC-006: A new regional language can be introduced and made selectable end-to-end with 0 changes required to existing screens or recorded data.

Assumptions:
- Assumes feature 001 (API platform) is already delivered (provides the boundary where a person's language/timezone is resolved and the means to publish the available-languages list with versioned, paginated, correlated responses).
- Assumes feature 005 (frontend foundation) is already delivered (provides the learner, instructor, administrator, and mobile surfaces, the translation-catalog wiring, and the theme/preference plumbing these features attach to).
- Assumes tenant and account context (features 006, 008) may later supply organization- or profile-level defaults; until then, language/timezone/region resolve from explicit choice → device/connection signal → platform default (English, with timezone and region defaults per the NEEDS CLARIFICATION items above).
- Assumes recorded amounts are stored in a single canonical currency and that display formatting never changes the stored value (Indian Rupees is the launch default currency).
- Assumes interface-text translation is the launch scope; translation of user-authored content (course titles, lessons) is out of scope for this feature.

Implements I18N; satisfies Article XV.
