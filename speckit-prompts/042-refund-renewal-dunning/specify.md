# 042 — Refunds, Renewals & Dunning (source prompt)

Close the post-purchase money lifecycle that feature 029 (billing & payments) explicitly deferred.

029 sells per-course prices and recurring subscriptions with an exactly-once settlement path, but it
left every "after the first payment" operation as a documented follow-up: no refund (full or partial),
no self-service cancel, no proration, and no renewal/dunning jobs — subscriptions simply lapse when
their period ends. Tax/GST is unmodeled (029 FR-018). This slice owns the recurring money lifecycle:

1. **Refunds (full & partial):** an authorized administrator (or an automated policy) refunds a settled
   payment in full or in part; the refund reconciles with the buyer's entitlement (a full course-invoice
   refund revokes the course entitlement; a subscription refund reflects on the subscription) and emits
   the corresponding tax credit note so books and the GST trail stay correct.
2. **Renewals:** a scheduled, idempotent job that, as each active subscription's period nears its end,
   raises the next period's invoice, attempts settlement, and — on success — extends the subscription
   for one more period and keeps the entitlement live with no gap.
3. **Dunning:** when a renewal (or any subscription) payment fails, run a bounded retry schedule with
   learner notifications at each step, moving the subscription to past-due, and finally to canceled
   (entitlement revoked) if every retry is exhausted.
4. **Cancellation & proration:** a buyer or admin cancels a subscription; choose immediate vs
   end-of-period; when refunding mid-period, prorate the unused portion and revoke entitlement
   accordingly.
5. **Idempotent, retry-safe scheduled jobs:** every tick (renewal sweep, dunning retry, period-lapse)
   is safe under redelivery and re-run — it never double-charges, double-refunds, double-revokes, or
   double-notifies — with a dead-letter path for exhausted jobs and missed-tick alarms for skipped runs.

Depends on 029 (billing: invoices/payments/subscriptions/entitlement, exactly-once settlement),
003 (jobs & events foundation: transactional outbox, backoff/DLQ, scheduler missed-tick detection),
033 (notification wiring: the outbox→notification path that delivers dunning/renewal messages),
and 035 (entitlement guard: the single decision point this slice's revokes/grants must stay consistent
with). It supplies the GST credit-note concept that 029 deferred (FR-018), staying tax-regime-agnostic.

Open questions: dunning retry schedule (how many attempts, what spacing) and the past-due grace window;
default cancellation policy (immediate vs end-of-period) and whether mid-period cancel refunds by
default; refund authority (admin-only vs learner self-service window); proration basis (calendar-day
vs usage). Surface these for the clarify pass; do not invent a tax regime (carry 029 FR-018 forward).
