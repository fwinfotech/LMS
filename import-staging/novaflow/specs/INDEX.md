# NovaFlow — Spec-Kit Feature Index

Generated 2026-06-20 from [docs/PRODUCT-GAP-ANALYSIS.md](../docs/PRODUCT-GAP-ANALYSIS.md). Every item in
the gap analysis (Buckets 1, 1b, 2, 3, and 4 / Lenses A–E) is covered by exactly one of the 22 epics
below. Each epic folder holds spec-kit artifacts: `spec.md` (what/why), `plan.md` (how), `tasks.md`
(dependency-ordered work). Project rules live in [`.specify/memory/constitution.md`](../.specify/memory/constitution.md).

Numbering continues after the historical build features (000–036) so these read as the next wave.

## Dependency-ordered epics

| # | Epic | Covers (gap-analysis source) | Depends on |
|---|------|------------------------------|------------|
| 040 | [graph-edge-api](040-graph-edge-api/) | B1: edge reading (`GET /v1/edges`), edge-create UI, navigable impact | — |
| 041 | [identity-access-apikeys](041-identity-access-apikeys/) | B3 auth, B1 role/member mgmt, Lens-E API keys | — |
| 042 | [audit-ledger-activity](042-audit-ledger-activity/) | B1 audit wiring, Lens-C activity feed, Lens-D trust page | 041 |
| 043 | [observability-ops](043-observability-ops/) | B3 observability, rate limiting, deploy/ops | — |
| 044 | [search-discovery](044-search-discovery/) | B3 search, B1 substring search, B2 search port, discovery dead-end | — |
| 045 | [views-filters-saved](045-views-filters-saved/) | B1 filtering + inter-block selection, Lens-B saved views, un-hardcoded collection | 040, 044 |
| 046 | [multihop-novaql-rollups](046-multihop-novaql-rollups/) | Lens-B multi-hop NovaQL, OKR roll-up, workload board, sprints | 040 |
| 047 | [critical-path-dashboard](047-critical-path-dashboard/) | B1 CPM dashboard, B2 slip-risk flag | 040 |
| 048 | [backend-analytics-forecasting](048-backend-analytics-forecasting/) | B1b client-only analytics → backend route + DTO, B2 CFD + aging-WIP | — |
| 049 | [dashboards-reporting](049-dashboards-reporting/) | B2 dashboard canvas, Lens-B dashboards, B1b reporting/export | 045, 048 |
| 050 | [collaboration-comments](050-collaboration-comments/) | Lens-B comments/@mentions, Lens-C reactions, followers | 040 (+existing crdt); produces events for 051 |
| 051 | [notifications-delivery](051-notifications-delivery/) | B1 notification routing, B3 notification delivery + inbox | 040, 041, 050 |
| 052 | [presence-conflict-inbox](052-presence-conflict-inbox/) | Lens-C presence heartbeat, B1 durable conflict inbox | 040 |
| 053 | [richtext-editor-timetravel](053-richtext-editor-timetravel/) | B2 rich-text editor + historical-content preview | — |
| 054 | [productivity-timetracking](054-productivity-timetracking/) | B2 WIP limits + celebrations, Lens-B time-tracking | 048, 056, 040 |
| 055 | [sharing-guest-intake](055-sharing-guest-intake/) | B1 public share, B2 intake + guest portal, Lens-C links, Lens-E embeds | 041, 042, 043, 050, 056, 060 |
| 056 | [finegrained-rbac](056-finegrained-rbac/) | Lens-D grant-edge RBAC, B2 effective-permission preview, `created_by` enforcement | 041 |
| 057 | [enterprise-compliance](057-enterprise-compliance/) | Lens-D SSO/SCIM, GDPR/DSAR, retention/legal-hold, admin console | 041, 042, 056 |
| 058 | [files-attachments](058-files-attachments/) | B3 files / object storage | 041 |
| 059 | [ai-layer](059-ai-layer/) | Lens-A all (NL→NovaQL, copilot, suggester, conflict resolver, digests, workflow author, slip narratives) | 044, 046, 042, 047 |
| 060 | [monetization-ecosystem](060-monetization-ecosystem/) | B3 billing, Lens-E webhooks, connector SDK, marketplace, entitlements | 041, 043, 042 |
| 061 | [ux-foundation](061-ux-foundation/) | B1b drag-and-drop, design system / a11y / i18n / theming, onboarding | — |

## Suggested build waves (matches §6 of the gap analysis)

1. **Make it visible**: 040 → 045, 047 (graph readable; dependency/CPM/views).
2. **Make it safe & operable**: 041 (auth keystone) → 042 (audit) → 043 (observability/ops); 056 (fine-grained authz) close behind.
3. **Make it queryable & competitive**: 044 (search), 046 (multi-hop NovaQL), 048 (analytics), 049 (dashboards).
4. **Make it collaborative & differentiated**: 050 → 051 → 052, 053, 054; then 059 (AI) once 044/046 land.
5. **Make it external & sellable**: 055 (sharing/guest/intake), 057 (enterprise), 058 (files), 060 (monetization); 061 (UX) threads throughout.

## Per-epic workflow (spec-kit)

Specs/plans/tasks are generated. To continue any epic toward implementation:

```bash
export SPECIFY_FEATURE=040-graph-edge-api      # pick an epic
# review specs/$SPECIFY_FEATURE/{spec,plan,tasks}.md, then:
/speckit.analyze     # cross-artifact consistency check
/speckit.implement   # execute tasks.md
```

## Historical as-built specs (000–036)

`specs/000-*` … `specs/036-*` are **backfilled "as-built" specifications** for features already built
and merged on `main` (each marked `Status: Built — as-built spec`). They were generated during the
`/speckit-analyze` pass to document the existing system retroactively. They describe what *is* built;
the forward-looking work to plan and implement is the 040–061 epics above.
