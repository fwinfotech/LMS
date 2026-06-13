# Lumen Design System (reference)

Source of truth: the Claude Design handoff at
`/Users/fwinfotech/Downloads/animation-design-system/project/Lumen LMS.dc.html` (+ `support.js`).
Bootstrap **004** implements this **pixel-faithfully** as `@repo/design-tokens`, `@repo/ui-web`
(React), `@repo/ui-native` (RN + NativeWind). Read the source HTML/CSS directly for exact values;
recreate the visual output, not the prototype's DOM.

## Brand
"**Lumen**" — Learning Platform. Web at `app.lumen.edu`; separate admin SPA; RN mobile app.
Multi-tenant: the current organization shows as a chip in the top bar.

## Tokens (CSS variables → `@repo/design-tokens`)
**Light:** `--bg #f5f7fc`, `--surface #ffffff`, `--surface-2 #f3f5fb`, `--inset #eef1f8`,
`--border #e8eaf3`, `--text #161a27`, `--muted #5d6478`, `--faint #969db2`,
`--primary #4f46e5`, `--primary-2 #6366f1`, `--primary-weak #eef0ff`, `--on-primary #ffffff`,
`--accent #0ea5e9`, `--success #15a34a`, `--warn #d97706`, `--danger #e11d48` (each with a `-weak`),
`--ring rgba(79,70,229,.18)`, layered `--shadow` / `--frame-shadow`.
**Dark (`[data-theme="dark"]`):** `--bg #0c0f18`, `--surface #151a26`, `--text #eef1fa`,
`--primary #818cf8`, `--accent #38bdf8`, etc. Theme toggle in the top bar.

## Typography
- **Plus Jakarta Sans** — body/UI (400–800).
- **Space Grotesk** — display headings + numeric stats (500–700).
- **JetBrains Mono** — code, metrics, timers, URLs.

## Shape & motion
- Radii ~11–18px; pill controls; soft multi-layer shadows.
- Motion keyframes: `riseIn, popIn, growX, growY, drawRing, floatY, blob, pulse, spin, frameIn,
  phoneIn, shimmer, dashmove, fadeIn, slideL`. **All animation is disabled under
  `@media (prefers-reduced-motion: reduce)`** (Art. XVI). Transitions ~.28–.4s ease.

## Roles (design → Lumen hierarchy)
`student` = **learner**, `teacher` = **instructor**, `admin` = **tenant-admin** (platform super-admin
and organization owner sit above, per Article V). Each role has its own nav + dashboards.

## Navigation
- Learner ("Learn"): Home, My Courses, Calendar, Grades, Certificates, Messages.
- Instructor ("Teach"): Grade, Build (course builder), Stats (analytics), Discussions/Inbox.
- Admin ("Administer"): Overview, Users, Access & Roles, Audit, Integrations, Reports, System health.

## Screens → owning feature(s)
| Screen | Feature(s) |
|--------|-----------|
| Student · Dashboard / Home (continue-learning, my courses, deadlines, announcement, streak, certs) | 030 (+016/020/024) |
| Student · Course player | 012 + 016 |
| Student · Assessment (timer, navigator, submit) | 017 + 018 |
| Student · Certificates | 020 |
| Student · Calendar | 023 |
| Student · Grades | 019 |
| Messages / Inbox · Teacher Discussions · Announcements | 022 (notify via 021) |
| Teacher · Grading queue (+ at-risk, completion) | 019 (+027) |
| Teacher · Course builder | 011 + 012 |
| Teacher · Analytics | 027 |
| Admin · Overview / KPIs / Platform health (jobs, cache, search, API latency) | 027 + 031 |
| Admin · Access & Roles | 008 + 031 |
| Admin · Audit log | 025 + 031 |
| Admin · Integrations & Webhooks | 028 + 031 |
| Notifications panel | 021 |

Assembly/polish of dashboards, nav shell, theming, and e2e lives in the experience features
**030 (web)**, **031 (admin)**, **032 (mobile)**; backend features consume the design system from the
start to avoid rework.
