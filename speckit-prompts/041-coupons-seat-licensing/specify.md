Promotional discount codes and B2B seat-license management on top of the existing billing capability — so an organization can buy access in bulk and hand it out, and so paid offerings can be discounted or trialled to win and convert learners. Today billing (029) sells a single per-course price or a flat recurring subscription with no notion of a discount code, a free trial, or a pool of seats an admin assigns to people; this slice fills that gap. It composes the enrollment grant (015) and the live entitlement decision (039/029) and is org-scoped under tenancy (006).

Capabilities to build:
- Coupons / discount codes: an admin creates a code that reduces a purchase by a percentage or a fixed amount; a code can expire on a date, cap total redemptions and/or redemptions per learner, and be scoped to all purchases, a specific course, or a category. At checkout a learner applies a code and the amount due drops accordingly.
- Stacking rules: whether two codes can combine, or one code per purchase wins (define the rule rather than allowing silent multi-discount).
- Seat-license pool: an org administrator buys a pool of N seats (one-time or recurring), tracked as total / assigned / available.
- Assign / revoke seats: an admin assigns a seat from the pool to a learner, which grants that learner a paid entitlement and an enrollment to the covered content; revoking a seat frees it back to the pool and ends the granted access.
- Free trials: a learner (or admin on their behalf) starts a time-boxed free trial of a paid course or plan that grants temporary entitlement and lapses automatically at the end, once per learner per offering.
- Redemption audit: every coupon redemption and every seat assign/revoke is recorded as a reviewable, tamper-evident event.

Dependencies:
- 029 billing (plans, products, invoices, payments, exactly-once settlement, the entitlement decision a discounted/seat/trial purchase still flows through).
- 015 enrollments (the access grant a seat assignment produces, and the access removal a revoke produces).
- 039 entitlement (the live access decision a seat or trial confers and a revoke/expiry withdraws).
- 006 tenancy/organizations (the org that owns a coupon, a seat pool, and the learners seats are assigned to; org-level licensing).

Open questions:
- Coupon stacking: one code per purchase, or allow combining percentage + fixed?
- Does a fixed-amount coupon ever reduce a charge below zero (clamp to zero / minimum charge)?
- Seat revocation mid-course: does the learner keep progress/records (access ends but history preserved), and can a freed seat be reassigned immediately?
- Free-trial conversion: at trial end, auto-charge a saved instrument, or simply lapse to no-access until the learner pays?
- Are seats assignable only to learners already in the org, or can assigning a seat also invite a new member?

Implements BILLING-SEATS; satisfies Articles IV, V, X, XIV (also II, VI).
