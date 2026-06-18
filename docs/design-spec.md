# Lumen LMS — Pixel-Perfect Design Specification

Single source of truth for recreating the Lumen LMS UI exactly in **React (web)** and **React Native (mobile)**.

Extracted verbatim from the Claude Design handoff bundle:
- `animation-design-system/project/Lumen LMS.dc.html` (template + `<script data-dc-script>` logic/data)
- `animation-design-system/project/support.js` (the design-tool template runtime — engine only; no app data lives here)

> **Templating note.** The handoff uses a `<x-dc>` template syntax: `{{ var }}` interpolation, `<sc-for list as>` loops, `<sc-if value>` conditionals. All `{{ }}` values are produced by the `renderVals()` method of the `Component extends DCLogic` class at the bottom of the HTML. This spec resolves every placeholder to its real value. The runtime (`support.js`) is a generic React-on-the-fly compiler and contains **no app content** — ignore it for visual reproduction except to understand that the prototype renders into React 18 UMD.

---

## 0. Prototype-only artifacts (DO NOT copy into the real app)

These exist purely to present the design in the handoff "stage" and should **not** be reproduced in production:

- The **page chrome stage**: the radial-gradient stage background, the dotted grid overlay, the two animated `blob` orbs, the centered top bar with **Replay motion** button + **theme toggle**, and the **role-switch segmented control** (in a real app the role is the logged-in user's role, not a toggle).
- The **browser frame** (`macOS traffic lights`, fake URL bar `app.lumen.edu/…`, back-arrow) wrapping the desktop view. The real app is the *content inside* the frame.
- The **phone bezel** mock (rounded black bezel, notch/pill, status bar `9:41`, signal/battery glyphs). The real RN app provides its own status bar; reproduce the *screens inside*, not the bezel.
- The **caption / handoff strip** footer ("Backend features" chips like `enrollment`, `RecordLessonCompletion`, etc.) — this is documentation metadata, not UI.
- The fixed **632px frame height** and `overflow:hidden` + bottom fade gradient — a presentation constraint. Real screens scroll naturally.
- `$preview` width/height (1440×980) and the `defaultTheme` / `defaultRole` / `tenant` / `userName` enum "props" are the design tool's prop-editor metadata.
- **CSS typo duplicates** in the source (see §1) — only the corrected values are valid.

---

## 1. Design tokens (verbatim)

All tokens are CSS custom properties. Two themes: light (`:root`) and dark (`[data-theme="dark"]`).

> **Typo handling.** The source has a few mid-line typos where a token is declared with a garbage value and then **immediately re-declared** with the correct value. CSS last-wins, so use the LAST value. The bad lines are: `--muted:#5d footer;`, `--muted:#5e address;` (both overridden by `--muted:#5d6478;`), and dark `--faint:#5f real;` (overridden by `--faint:#606a80;`). Do **not** reproduce the typo'd declarations.

### 1a. Light theme (`:root`)

| Token | Value | Use |
|---|---|---|
| `--stage-1` | `#eef1fb` | stage gradient top (prototype only) |
| `--stage-2` | `#e6eaf6` | stage gradient bottom (prototype only) |
| `--grid` | `rgba(30,40,90,.05)` | dotted grid overlay (prototype only) |
| `--bg` | `#f5f7fc` | app canvas / page background |
| `--surface` | `#ffffff` | cards, panels, top bar pills |
| `--surface-2` | `#f3f5fb` | inset rows, secondary surfaces, browser bar |
| `--inset` | `#eef1f8` | progress-bar tracks, donut track |
| `--border` | `#e8eaf3` | default 1px borders |
| `--border-strong` | `#dde0ec` | frame border, dividers, dashed add-button |
| `--text` | `#161a27` | primary text |
| `--muted` | `#5d6478` | secondary text (last-wins; ignore `#5d footer`, `#5e address`) |
| `--faint` | `#969db2` | tertiary text, captions, mono meta |
| `--primary` | `#4f46e5` | brand / primary actions |
| `--primary-2` | `#6366f1` | gradient stop / accents |
| `--primary-weak` | `#eef0ff` | active nav bg, soft primary chips |
| `--on-primary` | `#ffffff` | text/icon on primary |
| `--accent` | `#0ea5e9` | secondary brand (cyan) |
| `--accent-weak` | `#e7f6fe` | soft accent bg |
| `--success` | `#15a34a` | success state |
| `--success-weak` | `#e6f6ec` | soft success bg |
| `--warn` | `#d97706` | warning state |
| `--warn-weak` | `#fdf1e2` | soft warning bg |
| `--danger` | `#e11d48` | error/danger state |
| `--danger-weak` | `#fdebef` | soft danger bg |
| `--shadow` | `0 1px 2px rgba(20,28,60,.04), 0 10px 30px -12px rgba(20,28,60,.14)` | card shadow |
| `--frame-shadow` | `0 60px 130px -34px rgba(22,28,64,.45), 0 18px 40px -24px rgba(22,28,64,.30)` | frame/phone shadow (prototype) |
| `--bezel` | `#0b0d14` | phone bezel core (prototype) |
| `--bezel-edge` | `#23262f` | phone bezel edge (prototype) |
| `--topbar` | `rgba(255,255,255,.72)` | translucent top bar (declared, see notes) |
| `--ring` | `rgba(79,70,229,.18)` | focus glow / primary button shadow tint |

### 1b. Dark theme (`[data-theme="dark"]`)

| Token | Value |
|---|---|
| `--stage-1` | `#080a12` |
| `--stage-2` | `#0c0f1a` |
| `--grid` | `rgba(255,255,255,.04)` |
| `--bg` | `#0c0f18` |
| `--surface` | `#151a26` |
| `--surface-2` | `#1b2130` |
| `--inset` | `#10141e` |
| `--border` | `#262d3d` |
| `--border-strong` | `#313a4e` |
| `--text` | `#eef1fa` |
| `--muted` | `#9aa3ba` |
| `--faint` | `#606a80` (last-wins; ignore `#5f real`) |
| `--primary` | `#818cf8` |
| `--primary-2` | `#a5b4fc` |
| `--primary-weak` | `#1e2236` |
| `--on-primary` | `#0b0d16` |
| `--accent` | `#38bdf8` |
| `--accent-weak` | `#10283a` |
| `--success` | `#34d399` |
| `--success-weak` | `#10261c` |
| `--warn` | `#fbbf24` |
| `--warn-weak` | `#2a2110` |
| `--danger` | `#fb7185` |
| `--danger-weak` | `#2a1118` |
| `--shadow` | `0 1px 2px rgba(0,0,0,.4), 0 14px 36px -14px rgba(0,0,0,.6)` |
| `--frame-shadow` | `0 60px 140px -34px rgba(0,0,0,.85), 0 18px 50px -24px rgba(0,0,0,.6)` |
| `--bezel` | `#05070c` |
| `--bezel-edge` | `#1b1f2a` |
| `--topbar` | `rgba(16,20,30,.6)` |
| `--ring` | `rgba(129,140,248,.22)` |

### 1c. Hard-coded colors (not tokenized)

Some palette colors are used as literal hex (mostly avatar/course accent colors and theme-fixed UI). Keep these literal in both themes:

- Avatar / course accents: `#4f46e5` (indigo), `#0ea5e9` (sky), `#16a34a` (green), `#d97706` (amber), `#db2777` (pink), `#7c3aed` (violet — admin), `#e11d48` (rose), `#6366f1` (indigo-2), `#64748b` (slate — system actor).
- Traffic-light dots (browser bar, prototype): `#ff5f57`, `#febc2e`, `#28c840`.
- Player/video poster gradient: `linear-gradient(135deg,#1e1b4b,#0c4a6e)`.
- White on gradient heroes: `#fff` literal.

### 1d. Global rules, transitions, scrollbar

```css
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family:'Plus Jakarta Sans',system-ui,sans-serif; }
/* theme cross-fade — applied to every element under [data-theme] */
[data-theme] * { transition: background-color .4s ease, border-color .4s ease, color .28s ease, fill .4s ease, box-shadow .4s ease; }
::-webkit-scrollbar { width:0; height:0; }   /* scrollbars hidden */
@media (prefers-reduced-motion: reduce){ * { animation:none !important } }
```

There is also a JS guard that, if the first `requestAnimationFrame` hasn't fired within 800ms, injects `*{animation-duration:0s;animation-delay:0s}` (so motion never blocks first paint). Reproduce the reduced-motion media query at minimum.

### 1e. `@keyframes` (names + what they animate)

| Name | Animates |
|---|---|
| `riseIn` | `opacity 0→1`, `translateY(16px)→0` — card/list entrance |
| `popIn` | `opacity 0→1`, `scale(.94)→1` — hero/featured entrance |
| `growX` | `transform: scaleX(0)→1` (transform-origin:left) — horizontal progress bars |
| `growY` | `transform: scaleY(.04)→1` (transform-origin:bottom) — vertical bar chart |
| `drawRing` | `stroke-dashoffset: var(--circ)→var(--off)` — donut & line-chart draw-on |
| `floatY` | `translateY(0→-14px→0)` — (defined; not referenced) |
| `blob` | `translate + scale` orbit loop — background orbs (prototype) |
| `pulse` | `opacity 1→.35→1` — live status dot |
| `spin` | `rotate(360deg)` — (defined; not referenced) |
| `frameIn` | `opacity 0→1`, `translateY(34px) scale(.985)→none` — desktop frame entrance (prototype) |
| `phoneIn` | `opacity 0→1`, `translateY(44px) scale(.97)→none` — phone frame entrance (prototype) |
| `shimmer` | `background-position -200%→200%` — (defined; not referenced) |
| `dashmove` | `stroke-dashoffset → -24` — (defined; not referenced) |
| `fadeIn` | `opacity 0→1` — notif scrim |
| `slideL` | `translateX(100%)→none` — notif drawer slide-in |

### 1f. Fonts

Loaded via Google Fonts:
```
Plus Jakarta Sans: 400;500;600;700;800
Space Grotesk:      500;600;700
JetBrains Mono:     400;500
```

| Family | Used for |
|---|---|
| **Plus Jakarta Sans** (`'Plus Jakarta Sans',system-ui,sans-serif`) | Body / default everywhere; UI labels, titles, buttons, paragraphs. |
| **Space Grotesk** (`'Space Grotesk',sans-serif`) | The wordmark "Lumen" (700, 19px) and **all big numerals/stats** (stat values, KPI values, health values, certificate recipient name, discussion overview numbers, mobile donut `62%` text). Weight 700. |
| **JetBrains Mono** (`'JetBrains Mono',monospace`) | Code/meta/monospace: URL bar, course codes (`CS-201`), credential IDs, timers, durations, IP addresses, chart axis labels, audit timestamps/actions/resources, webhook URLs, "Backend features" chips. Weights 400/500. |

---

## 2. Typography scale

px values are literal from the source. Default family Plus Jakarta Sans unless noted.

| Role | size | weight | letter-spacing | transform | family / notes |
|---|---|---|---|---|---|
| Page title (`h1`) | 24px | 800 | -.02em | — | screen header title |
| Wordmark "Lumen" | 19px | 700 | -.02em | — | Space Grotesk |
| Mobile section big number (e.g. "27 to grade") | 19px | 800 | — | — | |
| Section header (panel titles, bold) | 13.5px | 800 | — | — | "Upcoming deadlines", "Grading queue", etc. |
| Card title (course/thread) | 14px | 700–800 | — | — | |
| Featured/hero course title | 20px | 800 | -.02em | — | continue-learning hero (desktop) |
| Lesson title (player card) | 17px | 800 | — | — | |
| Quiz question | 17px | 700 | — (line-height 1.45) | — | desktop (15px on mobile) |
| Stat / KPI number | 25–26px | 700 | -.02em | — | Space Grotesk (25 stat, 26 KPI) |
| Health value | 21px | 700 | — | — | Space Grotesk |
| Mobile health value | 22px | 700 | — | — | Space Grotesk |
| Certificate recipient | 25px | 700 | -.01em | — | Space Grotesk |
| Eyebrow (header) | 12.5px | 600 | — | — | color `--primary` |
| Eyebrow (uppercase, cards) | 11–11.5px | 700 | .06–.10em | uppercase | "CONTINUE LEARNING", "CERTIFICATE OF COMPLETION" |
| Nav section header | 10.5px | 700 | .13em | uppercase | sidebar group label |
| Logo subtitle "LEARNING PLATFORM" | 10.5px | 600 | .14em | uppercase | |
| Stat label | 11.5px | 700 | .05em | uppercase | |
| Nav item label | 13.5px | 600 (700 active) | — | — | |
| Body text / paragraph | 13px | 400–600 | — (line-height 1.5–1.6) | — | lesson desc, announcement |
| List row title | 12.5–13px | 700 | — | — | |
| List row subtitle | 11–11.5px | — | — | — | color `--faint` |
| Caption / meta | 10.5–11.5px | 400–600 | — | — | color `--faint` |
| Badge / pill text | 10–11.5px | 700 | — | — | |
| Tiny mono meta | 9.5–11px | 400–600 | — | — | JetBrains Mono |
| Button (primary/secondary) | 13–13.5px | 700 | — | — | |
| Small button (Grade) | 12px | 700 | — | — | |
| Mobile tab label | 9.5px | 700 | — | — | |

---

## 3. Reusable components

All radii/padding/shadows are literal. "token" = CSS var from §1.

### 3.1 Top bar (prototype stage chrome)
- Layout: flex row, `align-items:center`, `gap:18px`, `flex-wrap:wrap`, `padding:20px clamp(18px,4vw,48px)`.
- Logo block: 38×38 tile, `border-radius:11px`, `background:linear-gradient(140deg,var(--primary),var(--accent))`, inner 15×15 white dot with inset ring `box-shadow:0 0 0 3px color-mix(...on-primary 30%) inset`, tile shadow `0 8px 20px -6px var(--ring)`.
- Wordmark "Lumen" (Space Grotesk 700 19px) + subtitle.
- Vertical divider: 1×26 `--border-strong`, margin `0 4px`.
- **Tenant badge** (see 3.x).
- Right cluster: replay icon-button, theme toggle.

### 3.2 Role-switch segmented control (prototype)
- Container: flex, `gap:5px`, `padding:5px`, `border-radius:14px`, `background:var(--surface)`, `1px solid var(--border)`, `box-shadow:var(--shadow)`.
- Button **default**: `display:flex;align-items:center;gap:7px;padding:9px 15px;border-radius:10px;border:none;background:transparent;color:var(--muted);font-weight:700;font-size:13px;cursor:pointer;`
- Button **active**: same but `background:var(--primary);color:var(--on-primary);box-shadow:0 8px 18px -8px var(--ring);`
- Items: Student (book icon), Teacher (grade icon), Admin (shield icon).

### 3.3 Theme toggle
- 74×40 pill, `border-radius:999px`, `border:1px solid var(--border)`, `background:var(--surface-2)`, `box-shadow:var(--shadow) inset, var(--shadow)`.
- Sun glyph at left 13px (`color:var(--warn)`), moon glyph at right 14px (`color:var(--primary-2)`).
- Knob: `position:absolute;top:4px;left:4px;width:32px;height:32px;border-radius:50%;background:var(--primary);box-shadow:0 4px 10px -2px var(--ring);transform:translateX(0 | 34px);transition:transform .35s cubic-bezier(.2,.7,.2,1);` (34px when dark).

### 3.4 Icon button (generic)
- 40×40, `border-radius:11–12px`, `border:1px solid var(--border)`, `background:var(--surface)`, `color:var(--muted)`, `display:grid;place-items:center`, `box-shadow:var(--shadow)` (on stage). SVG 17×17, stroke-width ~2.1.
- Smaller variants: 34×34 / 32×32 / 30×30 with `border-radius:9–10px` for in-card buttons.

### 3.5 Tenant badge
`display:flex;align-items:center;gap:7px;padding:7px 12px;border-radius:999px;background:var(--surface);border:1px solid var(--border);font-size:12.5px;font-weight:600;color:var(--muted);box-shadow:var(--shadow);` with a 7×7 `--success` dot prefix. Text = tenant name.

### 3.6 Sidebar nav item
- **Default**: `display:flex;align-items:center;gap:11px;padding:9px 11px;border-radius:11px;cursor:pointer;color:var(--muted);`
- **Active**: same + `color:var(--primary);background:var(--primary-weak);font-weight:700;`
- Icon slot: 18×18 grid-centered. Label: 13.5px, 600 (700 when active), `white-space:nowrap`.
- Optional **badge** (right-aligned `margin-left:auto`): `font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:999px;background:var(--primary);color:var(--on-primary);`

### 3.7 User chip (sidebar footer)
`margin-top:auto;display:flex;align-items:center;gap:10px;padding:10px;border-radius:12px;background:var(--surface-2);`
- Avatar: 32×32, `border-radius:9px`, `background:{me.color}`, white text, weight 700, 12.5px, grid-centered initials.
- Name 12.5px/700 (ellipsis); sub 10.5px `--faint` (ellipsis).

### 3.8 Stat / KPI card
`background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:14px;box-shadow:var(--shadow);` + `animation:riseIn .55s ease both` with stagger delay.
- Top row: icon (color = `s.color`) + label (11.5px/700 uppercase `.05em`, color `--muted`).
- Value: Space Grotesk 25px/700 `-.02em`, `margin-top:6px`.
- Sub: 11.5px `--faint`, `margin-top:1px`.
- **KPI (admin) variant**: `padding:14px`, value 26px; delta row `display:flex;gap:4px;font-size:11.5px;font-weight:700;color:{k.color}` with arrow glyph (`▲` / `•`).

### 3.9 Gradient "Continue learning" hero (desktop)
`position:relative;border-radius:18px;overflow:hidden;padding:20px;background:linear-gradient(125deg,var(--primary),var(--accent));color:#fff;box-shadow:0 22px 44px -20px var(--ring);` + `animation:popIn .6s ease both .05s`.
- Two decorative white circles: 160×160 at `right:-30px;top:-30px` (`rgba(255,255,255,.14)`); 120×120 at `right:30px;bottom:-50px` (`rgba(255,255,255,.10)`).
- Eyebrow "CONTINUE LEARNING" 11.5px/700 `.08em` uppercase opacity .85.
- Course title 20px/800 `-.02em`; module·lesson 13px opacity .92.
- Progress bar (thick, on dark): track `height:8px;border-radius:99px;background:rgba(255,255,255,.28)`; fill `background:#fff`, `animation:growX 1s cubic-bezier(.2,.7,.2,1) both .25s`; trailing `{progress}%` 13px/700.
- CTA button: white bg, `color:var(--primary)`, `padding:10px 18px;border-radius:11px;font-weight:700;font-size:13.5px`, play icon.

### 3.10 Course card
`background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:14px;box-shadow:var(--shadow);` + `animation:riseIn .5s ease both` (staggered).
- Header: 34×34 colored tile (`border-radius:10px;background:{c.color}`, white icon) + course code (JetBrains Mono 11px/500 `--faint`).
- Title 14px/700 `margin-top:10px` (line-height 1.25); prof 11.5px `--faint`.
- Progress bar (thin): track `height:6px;border-radius:99px;background:var(--inset)`; fill `background:{c.color}`, `animation:growX .9s ease both .3s`; trailing `{progress}%` 11px/700 `--muted`.

### 3.11 Progress bars
- **Thick (hero)**: 8px track; on dark surfaces track `rgba(255,255,255,.28)`, fill `#fff`. On light card track `var(--inset)`, fill `{color}`.
- **Thin (cards/lists)**: 6px track `var(--inset)`, fill `{color}` or `var(--primary)`.
- **Player scrubber**: 5px; **mobile scrubber**: 4px.
- All fills: `border-radius:99px;transform-origin:left;animation:growX …`.

### 3.12 List row (deadline / queue / risk / outline / approval)
Generic inset row: `display:flex;align-items:center;gap:10–12px;padding:8–11px;border-radius:11px;background:var(--surface-2);`
- **Deadline**: leading 6×34 color bar (`border-radius:99px;background:{d.color}`); title 12.5px/700; course 11px `--faint`; right `{due}` 11px/700 colored.
- **Grading queue row** (desktop): `padding:11px 16px;border-top:1px solid var(--border)` (no inset bg), 34×34 colored initials tile, name 13px/700, `{assignment} · {course}` 11.5px `--faint`, `{when}` 11px `--faint`, "Grade" button.
- **At-risk row**: 30×30 colored initials tile, name 12px/700, reason 11px `--faint`, score 11px/700 `--danger`.
- **Outline item** (player): `padding:10px;border-radius:11px;background:{state bg}`, status icon, title 12.5px/700 colored by state, duration mono 11px `--faint`.

### 3.13 Pill / badge
- **Soft status pill**: `font-size:10.5–11.5px;font-weight:700;padding:3px 9px–5px 11px;border-radius:99px;` colored fg + weak bg pairs, e.g. warn (`color:var(--warn);background:var(--warn-weak)`), success, danger, primary (`--primary` on `--primary-weak`).
- **Count badge** (nav/header): `font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:999px;background:var(--primary);color:var(--on-primary)`.
- **"LIVE" badge** (mobile): 9.5px/800 `color:var(--danger);background:var(--danger-weak);padding:3px 8px;border-radius:99px`.

### 3.14 Buttons
- **Primary**: `background:var(--primary);color:var(--on-primary);font-weight:700;border:none;border-radius:11px;`; header CTA is `height:40px;padding:0 16px;font-size:13px;box-shadow:0 10px 22px -10px var(--ring)`; in-card primary `padding:10px 16–22px;font-size:13–13.5px`.
- **Secondary / ghost**: `background:var(--surface);border:1px solid var(--border);color:var(--text)|var(--muted);font-weight:700;border-radius:11px;padding:10px 16px;`
- **Small (Grade)**: `padding:7px 14px;border-radius:9px;background:var(--primary);color:var(--on-primary);font-weight:700;font-size:12px`.
- **Disabled (Publish)**: `background:var(--primary);opacity:.5;cursor:not-allowed`.
- **Dashed add**: `border:1px dashed var(--border-strong);background:transparent;color:var(--muted);border-radius:10px;padding:9px 14px;font-weight:700;font-size:12.5px` (label "＋ Add module").
- **Link/text button**: `color:var(--primary);background:none;border:none;font-weight:700` (e.g. "View all", "Reply", "Mark all read").

### 3.15 Search field (header)
`display:flex;align-items:center;gap:8px;padding:9px 14px;border-radius:11px;background:var(--surface);border:1px solid var(--border);color:var(--faint);font-size:12.5px;min-width:180px;` with leading 15×15 magnifier; placeholder text per screen (see §4).

### 3.16 Segmented tabs (player)
- Container: flex `gap:6px`.
- Tab **active**: `padding:8px 14px;border-radius:9px;border:none;background:var(--primary-weak);color:var(--primary);font-weight:700;font-size:12.5px`.
- Tab **inactive**: `…background:transparent;color:var(--muted);font-weight:600;`
- Tabs: Overview (active), Transcript, Resources, Q&A.
- Calendar week/month toggle is a similar pill group inside `background:var(--surface-2)` with active chip `background:var(--surface);box-shadow:var(--shadow)`.

### 3.17 Quiz option
- **Default**: `display:flex;align-items:center;gap:13px;padding:13px 14px;border-radius:13px;border:1.5px solid var(--border);background:var(--surface);cursor:pointer;`
- **Selected**: `…border:1.5px solid var(--primary);background:var(--primary-weak);`
- Key chip **default**: `width:28px;height:28px;border-radius:8px;display:grid;place-items:center;font-weight:700;font-size:13px;background:var(--surface-2);color:var(--muted);`
- Key chip **selected**: `…background:var(--primary);color:var(--on-primary);`
- Option text: 13.5px/600 (13px mobile). Entrance `animation:riseIn .45s ease both`.

### 3.18 Question navigator cell
30×30, `border-radius:9px`, grid-centered, 12px/700, `border:1.5px solid`. State styles (`qdot(bg,col,border)`):
- **done**: bg `--primary`, text `--on-primary`, border `--primary`.
- **current**: bg `--primary-weak`, text `--primary`, border `--primary`.
- **flag**: bg `--warn-weak`, text `--warn`, border `--warn`.
- **todo**: bg `--surface-2`, text `--faint`, border `--border`.
- Legend: 9×9 swatches — Answered (`--primary`), Flagged (`--warn`).

### 3.19 Donut chart
SVG `viewBox 0 0 36 36`. Track circle: `r=15.9;fill:none;stroke:var(--inset);stroke-width:4`. Value circle: same r, `stroke:var(--primary);stroke-width:4;stroke-dasharray:100;stroke-dashoffset:{off};stroke-linecap:round;transform:rotate(-90 18 18)`, `animation:drawRing 1.2s ease both .3s` with `--circ:100; --off:{off}`. Admin role-distribution donut: 96×96, `--off:22` (≈78% filled). Legend rows with 9×9 rounded swatches: Students 78% (`--primary`), Teachers 17% (`--accent`), Admins 5% (`--inset`).
- Mobile donut: 66×66, `stroke-width:3.4`, track `rgba(255,255,255,.28)`, value `#fff`, `--off:38` (62%), centered `text` "62%" Space Grotesk 9px/700 white.

### 3.20 Line / area chart (enrollment trend)
SVG `viewBox 0 0 320 110;preserveAspectRatio:none;width:100%;height:120px`.
- Area: `<path fill="url(#lg)">` where `lg` is vertical gradient `--primary` `.28`→`0`.
- Line: `stroke:var(--primary);stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:600;stroke-dashoffset:600`, `animation:drawRing 1.4s ease both .2s` with `--circ:600;--off:0`.
- Data values `tv=[22,30,28,44,52,68]`; geometry: W=320,H=110,pad=6,max=74,min=16. Path computed: `x = 6 + i*(320-12)/5`, `y = 110-6 - ((v-16)/(74-16))*(110-12)`. X axis labels (JetBrains Mono 10.5px `--faint`): Sep Oct Nov Dec Jan Feb.
- Analytics "Completion over time" reuses the same path with **success** color (gradient `lg2`).

### 3.21 Vertical bar chart (score distribution)
Container `display:flex;align-items:flex-end;gap:10px;height:120px`. Each bar: `width:100%;border-radius:6px 6px 0 0;background:linear-gradient(180deg,var(--primary),var(--primary-2));height:{h}%;transform-origin:bottom;animation:growY .8s cubic-bezier(.2,.7,.2,1) both`. Heights `h = round(v/50*100)`. Buckets (mono 10px label): `<50`(8), `50`(14), `60`(22), `70`(38), `80`(46), `90+`(28).

### 3.22 Certificate card (featured)
`position:relative;border-radius:18px;overflow:hidden;padding:22px;background:var(--surface);border:1px solid var(--border);box-shadow:var(--shadow);` + `animation:popIn .6s`. Inner decorative frame: `position:absolute;inset:8px;border:2px solid color-mix(in srgb,var(--primary) 20%,transparent);border-radius:14px`.
- 46×46 gradient seal tile (`linear-gradient(140deg,var(--primary),var(--accent))`, white award icon).
- Eyebrow "CERTIFICATE OF COMPLETION" 11px/700 `.1em` uppercase `--faint` + credId (mono 11px `--faint`).
- "This certifies that" 13px `--muted`; recipient Space Grotesk 25px/700; "has successfully completed" 13px; course 18px/800 + `· {code}` (mono 13px `--faint`).
- Grade/Issued labels 10.5px uppercase `.06em` `--faint`; grade value 15px/800 `--success`; issued 15px/700.
- "Verified" pill (success). Buttons: Download PDF (primary), Share (secondary).

### 3.23 Toast / notification (drawer item)
Drawer item: `display:flex;gap:12px;padding:12px;border-radius:13px;background:{n.bg}` (`color-mix(in srgb,var(--primary) 7%, var(--surface))` when unread, else transparent), `animation:riseIn .4s ease both`.
- 36×36 icon tile: `border-radius:10px;color:{n.color};background:color-mix(in srgb,{n.color} 14%,transparent)`.
- Title 13px/700 + time 10.5px `--faint` (`margin-left:auto`); body 12px `--muted` line-height 1.4; event tag (mono 9.5px/600 `--faint`, `padding:2px 7px;border-radius:6px;background:var(--surface-2)`); unread dot 8×8 `--primary`.

---

## 4. Screens — desktop frame

**Frame chrome (prototype):** rounded 18px frame, `background:var(--surface)`, `1px solid var(--border-strong)`, `var(--frame-shadow)`. Browser bar `padding:11px 16px;background:var(--surface-2);border-bottom:1px solid var(--border)`: 3 traffic-light dots (11×11: `#ff5f57`,`#febc2e`,`#28c840`), centered URL pill (max-width 420px, `border-radius:9px;background:var(--bg);border:1px solid var(--border);font-size:12px;color:var(--muted)`, mono, lock icon + `app.lumen.edu{url}`), back-arrow.

**Content area:** fixed `height:632px;background:var(--bg);display:flex;overflow:hidden`.

**Sidebar:** `width:198px;flex-shrink:0;border-right:1px solid var(--border);padding:18px 12px;display:flex;flex-direction:column;gap:4px;background:var(--surface)`. Top: nav section header (uppercase). Then nav items. Footer: user chip (`margin-top:auto`).

**Main area:** `flex:1;padding:22px 26px;overflow:hidden;position:relative`.
- **Header row** (`display:flex;align-items:flex-start;gap:16px;margin-bottom:18px`): eyebrow (12.5px/600 `--primary`) + `h1` title (24px/800), spacer, search field (`min-width:180px`), notification icon button (40×40, danger dot at `top:9px;right:10px`), primary CTA button (`height:40px`).
- Bottom fade: `position:absolute;left:0;right:0;bottom:0;height:46px;background:linear-gradient(180deg,transparent,var(--bg))` (prototype only).

Per screen, header content comes from `screenCfg[screen]` → `{eyebrow, title, search (placeholder), cta, url}`.

---

### 4.1 Student · Dashboard (`screen='dashboard'`)
Header: eyebrow **"Spring 2025 · Week 8"**, title **"Good morning, Maya"** (`Good morning, {first}`), search **"Search courses…"**, CTA **"Browse catalog"**, url `/dashboard`.

**Row 1 — stats** `grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px` (`sStats`):
1. Streak — `12d` — "Personal best" — warn — flame icon
2. This week — `8.5h` — "+1.2h vs last" — accent — clock
3. Avg grade — `A−` — "Top 15% of class" — success — star
4. Credits — `46` — "of 120 required" — primary — cert

**Row 2** `grid-template-columns:1.55fr 1fr;gap:14px`.
- **Left column**:
  - Continue-learning hero (`sContinue`): course **"Data Structures & Algorithms"**, module **"Module 4 · Trees"**, lesson **"AVL Trees & Balancing"**, progress **62%**, CTA "Resume lesson".
  - "My courses" header (14px/800) + "View all" link.
  - Courses grid `1fr 1fr;gap:12px` (`sCourses`):
    - CS-201 · Data Structures · Dr. Alan Reeve · 62% · `#4f46e5` · book
    - MATH-210 · Linear Algebra · Dr. Priya Nair · 48% · `#0ea5e9` · chart
    - CS-150 · Web Systems · Prof. Liu Wen · 81% · `#16a34a` · bolt
    - PHYS-101 · Mechanics · Dr. Omar Haddad · 34% · `#d97706` · star
- **Right column**:
  - **Upcoming deadlines** card (calendar icon `--danger`), rows (`sDeadlines`):
    - Quiz: Big-O Notation — CS-201 · Algorithms — "Tonight" — danger
    - Problem Set 6 — MATH-210 · Linear Algebra — "2 days" — warn
    - Lab Report 3 — PHYS-101 · Mechanics — "5 days" — accent
  - **Announcement** card (send icon `--accent`) (`sAnnounce`): avatar "AR" (primary), text *"Reminder: tomorrow's lecture covers red-black trees. Review §4.3 beforehand — it's on the midterm."*, from "Dr. Alan Reeve · 2h ago".
  - **Certificates banner**: `background:var(--success-weak);border:1px solid color-mix(success 26%)`; 38×38 success tile (award icon), "3 certificates earned" 13px/800 `--success`, "Verifiable · shareable to LinkedIn" 11.5px `--muted`.

### 4.2 Student · Course Player (`screen='player'`)
Header: eyebrow **"CS-201 · Module 4 · Trees"**, title **"AVL Trees & Balancing"**, search "Review/Search lessons…", CTA "Course outline", url `/learn/cs-201/avl`.

Grid `1.6fr 1fr;gap:16px`.
- **Left**:
  - Video poster: `aspect-ratio:16/9;border-radius:16px;background:linear-gradient(135deg,#1e1b4b,#0c4a6e)`, radial highlight overlay, centered 62×62 white round play button (`color:var(--primary)`). Bottom control bar (gradient scrim): elapsed `05:12` (mono), 5px scrubber at `pct=62%`, duration `14:20`.
  - Tabs: Overview (active) / Transcript / Resources / Q&A.
  - Lesson card: module eyebrow "MODULE 4 · TREES · 62% COMPLETE" 11.5px/700 uppercase `--primary`; lesson "AVL Trees & Balancing" 17px/800; description (`player.desc`): *"Self-balancing search trees keep insert, delete and lookup at O(log n) by restoring a height-balance invariant after every update. We derive the four rotation cases — LL, RR, LR and RL — then trace a worked re-balance step by step."* CTA "Mark complete & continue".
- **Right — Course outline** card (`height:max-content`): title + `{pct}%` pill (62%); subtitle "CS-201 · Data Structures"; items (`player.items`):
  - Binary Search Trees — 11:02 — **done** (check, success)
  - Tree Traversals — 09:40 — **done**
  - AVL Trees & Balancing — 14:20 — **current** (play, primary, `--primary-weak` bg)
  - Red-Black Trees — 16:05 — **next** (empty circle, muted)
  - Quiz: Tree Properties — 10 Q — **locked** (lock, faint)

### 4.3 Student · Assessment (`screen='assessment'`)
Header: eyebrow **"CS-201 · Timed assessment"**, title **"Quiz: Big-O Notation"**, search "Review flagged", CTA "Save & exit", url `/assess/big-o`.

Grid `1.7fr 1fr;gap:16px`.
- **Left** quiz card (`padding:20px`, popIn):
  - Top row: "Question 3 of 10" (12px/700 `--primary`), spacer, timer pill `12:43` (warn, mono, clock icon), "Saved" (success dot + 12px/700).
  - Progress bar 6px at 30% (primary).
  - Question (17px/700, `quiz.question`): *"What is the worst-case time complexity of searching for a key in a balanced binary search tree containing n nodes?"*
  - Options (`quiz.options`): A `O(1) — constant time`; **B `O(log n) — logarithmic time` (selected)**; C `O(n) — linear time`; D `O(n log n) — linearithmic time`.
  - Footer: "Previous" (ghost, chevron-left), "⚑ Flag" (ghost warn), spacer, "Next" (primary, chevron-right).
- **Right**:
  - **Question navigator** card: 5-col grid of 10 cells (`quiz.nav`): 1,2 done; 3 current; 4,5,6 todo; 7 flag; 8,9,10 todo. Legend Answered/Flagged.
  - Summary card (`background:var(--primary-weak);border:1px solid color-mix(primary 22%)`): "7 of 10 answered · 1 flagged" + full-width "Submit assessment" button.

### 4.4 Student · Certificates (`screen='certificates'`)
Header: eyebrow **"Achievements"**, title **"My certificates"**, search "Search credentials…", CTA "Share profile", url `/certificates`.

Grid `1.4fr 1fr;gap:16px`.
- **Left** featured certificate (`certs.featured`): credId **LMN-CS150-7F3A9C**, recipient **Maya Chen**, course **Web Systems · CS-150**, grade **A** (success), issued **Feb 28, 2025**, Verified pill, Download PDF + Share.
- **Right**:
  - **Earned · 3** card (`certs.earned`): Intro to Programming (CS-101 · Dec 2024, `#4f46e5`); Discrete Mathematics (MATH-120 · Dec 2024, `#0ea5e9`); Web Systems (CS-150 · Feb 2025, `#16a34a`). Each: 34×34 award tile + title + `{code} · {date}` mono.
  - **In progress** card (`certs.progress`): Data Structures (CS-201) 62%; Linear Algebra (MATH-210) 48%. Thin primary bars + "Complete the course to unlock your certificate".

### 4.5 Teacher · Grading (`screen='grading'`)
Header: eyebrow **"Teaching · Fall 2025"**, title **"Grading & classes"**, search "Search students…", CTA "New course", url `/teach/grading`.

**Row 1 — stats** (`tStats`):
1. Students — `184` — "Across 4 classes" — primary — users
2. To grade — `27` — "5 overdue" — warn — grade
3. Avg completion — `78%` — "+6% this week" — success — chart
4. Discussions — `12` — "3 need a reply" — accent — chat

**Row 2** `grid 1.5fr 1fr;gap:14px`.
- **Left — Grading queue** card (check-square icon `--primary`, "27 pending" warn pill). Rows (`tQueue`), each `border-top:1px solid var(--border)`:
  - JL James Lin — Essay: Recursion · CS-201 — 2h ago (`#4f46e5`)
  - SP Sofia Pérez — Problem Set 6 · MATH-210 — 4h ago (`#0ea5e9`)
  - DK Derek Khan — Lab Report 3 · PHYS-101 — Yesterday (`#16a34a`)
  - MA Mira Adeyemi — Quiz Review · CS-150 — Yesterday (`#d97706`)
  - TN Tomas Novak — Essay: Recursion · CS-201 — 2 days (`#db2777`)
  - Each row ends with a "Grade" button.
- **Right**:
  - **Course completion** card (`tCourses`): CS-201 Data Structures 78% (`#4f46e5`); MATH-210 Linear Algebra 64% (`#0ea5e9`); CS-150 Web Systems 91% (`#16a34a`); PHYS-101 Mechanics 52% (`#d97706`). Label row + thin bar each.
  - **At-risk students** card (triangle-alert `--danger`) (`tRisk`): RB Ravi Banerjee — Missed 3 deadlines — 42% (`#db2777`); EC Elena Costa — Low quiz scores — 51% (`#d97706`); YK Yuki Tan — No login in 9 days — 38% (`#e11d48`). Score in `--danger`.

### 4.6 Teacher · Course Builder (`screen='builder'`)
Header: eyebrow **"Course authoring"**, title **"Course builder"**, search "Search content…", CTA "Preview", url `/teach/cs-201/build`.

Grid `1.6fr 1fr;gap:16px`.
- **Left**:
  - Course header bar: 40×40 primary book tile, **"CS-201 · Data Structures"** 15px/800, version **"v3 · draft"** (mono `--faint`), status **"Draft"** warn pill, disabled "Publish" button (opacity .5, not-allowed).
  - Warning banner (`background:var(--danger-weak);border:1px solid color-mix(danger 26%)`, triangle-alert `--danger`): *"1 required item missing — add an assessment to "Module 4 · Trees" before this course can be published."*
  - Modules accordion card (`builder.modules`), each module row: drag-handle icon, name 13px/700, count 11px `--faint`, published/draft pill. Module **Module 4 · Trees** (`published:false`, "4 items") expands to items:
    - AVL Trees & Balancing — Video · 14:20 — **Published** (video icon)
    - Red-Black Trees — Video · 16:05 — **Published** (video)
    - Tree Rotations — Reading — Reading · 8 min — **Draft** (file)
    - Assessment (required) — Quiz · not added — **Missing** (alert, danger icon color)
    - (Module 1 · Foundations "4 lessons" Published; Module 2 · Linear Structures "5 lessons" Published — both with empty item lists.)
    - Footer: dashed "＋ Add module" button.
  - Item state pill colors: Published→success, Draft→warn, Missing→danger (each with matching weak bg).
- **Right — Lesson settings** card (`builder.settings`), each: uppercase label + value chip (`background:var(--surface-2);border:1px solid var(--border);border-radius:10px;padding:9px 11px`):
  - Lesson title → AVL Trees & Balancing
  - Type → Video lesson
  - Duration → 14:20
  - Release → On module start
  - Prerequisite → Tree Traversals

### 4.7 Teacher · Analytics (`screen='analytics'`)
Header: eyebrow **"Insights"**, title **"Class analytics"**, search "Filter cohort…", CTA "Export CSV", url `/teach/analytics`.

**Row 1 — KPIs** (`tan.kpis`, value colored, no delta): Avg score 82% (primary); Completion 78% (success); On-time 91% (accent); Active 168 (warn).

**Row 2** `grid 1fr 1fr;gap:14px`:
- **Score distribution** bar chart (`tan.dist`, see 3.21).
- **Completion over time** area/line chart in **success** color.

**Row 3 — assignments table** card: header grid `2fr 1fr 1fr 1fr` (Assignment / Submissions / Average / Median, 11px/700 uppercase `--faint`). Rows (`tan.assignments`):
- Essay: Recursion — 42/46 — 84% — 86%
- Problem Set 6 — 39/46 — 76% — 79%
- Quiz: Big-O — 45/46 — 88% — 90%
- Lab Report 3 — 40/46 — 81% — 83%
(Submissions & median mono; name & avg 700.)

### 4.8 Admin · Overview (`screen='overview'`)
Header: eyebrow **{tenant}** ("University of Northgate"), title **"Organization overview"**, search "Search users…", CTA "Invite users", url `/admin/overview`.

**Row 1 — KPIs** (`aKpis`, with delta + arrow):
- Active users — 14.2k — ▲ 8.4% (success)
- Enrollments — 38.7k — ▲ 18% (success)
- Courses — 612 — ▲ 24 new (success)
- Departments — 9 — • stable (muted)

**Row 2** `grid 1.5fr 1fr;gap:14px;margin-bottom:14px`:
- **Enrollment trend** card: "+18% this term" (success), area+line chart (primary), axis Sep–Feb.
- **Role distribution** card: 96×96 donut (78% filled) + legend Students 78% / Teachers 17% / Admins 5%.

**Row 3 — Platform health** card (activity icon `--success`, "● All systems operational" with pulsing dot). 4-col grid (`aHealth`):
- Background jobs — 1,284 — "queue: 12 · 0 failed" — primary — server
- Cache hit rate — 96.4% — "redis · p99 4ms" — success — bolt
- Search index — Synced — "612 docs · 40ms" — accent — search
- API latency — 82ms — "p95 · 99.98% up" — success — db
Each health tile: `padding:13px;border-radius:13px;background:var(--surface-2);border:1px solid var(--border)`, value Space Grotesk 21px/700, sub mono 10.5px `--faint`.

### 4.9 Admin · Access & Roles (`screen='access'`)
Header: eyebrow **"Access control"**, title **"Roles & permissions"**, search "Search users…", CTA "Invite users", url `/admin/access`.

Column stack `gap:14px`.
- **Access requests** `grid 1fr 1fr;gap:12px` (`access.requests`, `background:var(--primary-weak);border:1px solid color-mix(primary 20%)`):
  - DW Dr. D. Wallace — Requesting Teacher · Physics (`#4f46e5`)
  - BC Bulk enrollment — 48 students → CS-201 (`#0ea5e9`)
  - Each: 38×38 initials tile, name 13px/700, detail 11.5px `--muted`, green ✓ approve (34×34) + ✕ reject (34×34 ghost).
- **Lower row** `grid 1.5fr 1fr;gap:14px`:
  - **Users** card (header "Users" + "14,210 total" mono). Rows (`access.users`): 34×34 tile, name 12.5px/700, dept 11px `--faint`, role pill (colored by role: Student `--primary`, Teacher `--accent`, Admin `#7c3aed`; bg `color-mix({role} 14%)`), status dot+label (Active→success, Invited→warn):
    - MC Maya Chen — Computer Science — Student — Active (`#4f46e5`)
    - AR Alan Reeve — Computer Science — Teacher — Active (`#0ea5e9`)
    - PN Priya Nair — Mathematics — Teacher — Active (`#16a34a`)
    - SO Sarah Okonkwo — Administration — Admin — Active (`#7c3aed`)
    - JL James Lin — Computer Science — Student — Invited (`#d97706`)
  - **Permissions · RBAC** card (shield `--primary`). Matrix (`access.matrix` × `caps`). caps = [View, Author, Grade, Manage users, Billing]:
    - Student: View ✓ (others ·)
    - Teacher: View ✓, Author ✓, Grade ✓ (Manage/Billing ·)
    - Admin: all ✓
    - Each cell pill: on→`✓ {cap}` success bg/fg; off→`· {cap}` `--surface-2`/`--faint`.

### 4.10 Admin · Audit Log (`screen='audit'`)
Header: eyebrow **"Compliance"**, title **"Audit log"**, search "Search events…", CTA "Export log", url `/admin/audit`.

Grid `1.6fr 1fr;gap:14px`.
- **Left — Audit log** card: header "Audit log" + "Append-only" lock pill + "live · 24,108" (mono `--faint`). Column header grid `auto auto 1fr auto` (Time / Action / Resource / Actor). Rows (`audit.rows`):
  - 14:32:07 — GRANT (primary) — role:teacher → D. Wallace — SO Sarah Okonkwo (`#7c3aed`)
  - 14:18:44 — PUBLISH (accent) — course:CS-201 / lesson:avl — AR Alan Reeve (`#0ea5e9`)
  - 13:59:02 — ISSUE (success) — certificate:CS-150 / maya.chen — SY system (`#16a34a`)
  - 13:41:20 — SUBMIT (`#6366f1`) — submission:quiz / big-o — MC Maya Chen (`#4f46e5`)
  - 13:22:10 — UPDATE (warn) — tenant:northgate / settings — SO Sarah Okonkwo (`#7c3aed`)
  - 12:58:33 — DELETE (danger) — session:expired × 214 — SY system (`#64748b`)
  - Action pill: `color:{acColor};background:color-mix({acColor} 14%);font-family:mono`. ts/resource mono. Actor: 24×24 tile + name.
- **Right**:
  - **Compliance** card (`audit.compliance`), each: 30×30 success-check tile + label/sub:
    - DigiLocker — Verified · 1,204 records
    - CRS reporting — Synced · last 02:00
    - Consent records — Append-only · 8,910
    - Data retention — Policy · 7 years
  - Info note: shield icon + *"Immutable & tamper-evident via append-only triggers on `audit_log`."* (`audit_log` in mono).

### 4.11 Admin · Integrations & Webhooks (`screen='integrations'`)
Header: eyebrow **"Connections"**, title **"Integrations & webhooks"**, search "Search services…", CTA "Add webhook", url `/admin/integrations`.

Column stack `gap:14px`.
- **Services** `grid repeat(3,1fr);gap:12px` (`integ.services`), each card (popIn): 36×36 icon tile (`--surface-2` bg, `--primary` icon), name 13px/700, sub 11px `--faint`, status pill + a faux toggle (36×20 rounded, `background:{stColor}`, 16×16 white knob right). Status colors: Connected→success/success-weak, Action needed→warn/warn-weak.
  - SSO / SAML — Okta · 14.2k users — Connected (shield-check)
  - Payments & Billing — Stripe · INR — Connected (card)
  - Object Storage + CDN — S3 · CloudFront — Connected (db)
  - Search service — OpenSearch · 612 docs — Connected (search)
  - Email / SMTP — Postmark — Connected (mail)
  - Sentry + OpenTelemetry — Traces · errors — Action needed (alert)
- **Webhooks** card (zap/plug icon `--primary`, "OpenAPI 3.1" mono). Rows (`integ.webhooks`): url (mono 12.5px/700), events 11px `--faint`, last-status pill (mono; ok→success, fail→danger), replay icon button (32×32):
  - POST  /hooks/enrollment — LearnerEnrolled — 200 · 2m ago (ok)
  - POST  /hooks/grading — GradeCalculated — 200 · 6m ago (ok)
  - POST  /hooks/digilocker — CertificateIssued — Failed · retrying (fail)

### 4.12 Student · Calendar (`screen='calendar'`)
Header: eyebrow **"Spring 2025 · Week 8"**, title **"Calendar"**, search "Search events…", CTA "New event", url `/calendar`.

- Toolbar: month **"March 2025"** 15px/800, prev/next 30×30 buttons, spacer, Week/Month segmented toggle (Week active).
- **Week grid** `repeat(5,1fr);gap:10px` (`calendar.days`), each day cell `min-height:206px;padding:12px 10px;border-radius:14px`: day label (uppercase 11px/700 `--faint`) + date (today = 22×22 primary circle with white number; else 13px/800). Events (`background:color-mix({color} 12%);border-left:3px solid {color}`): time (mono 10px/700 colored), title 11.5px/700, kind 10px `--faint`.
  - Mon 3 (today): Algorithms Lecture 10:00 (`#4f46e5`, Lecture); Linear Algebra Lab 14:00 (`#0ea5e9`, Lab)
  - Tue 4: Quiz: Big-O Notation 20:00 (`#d97706`, Due tonight)
  - Wed 5: Web Systems 11:00 (`#16a34a`, Lecture); Office Hours 15:00 (`#6366f1`, Meeting)
  - Thu 6: Mechanics 09:00 (`#d97706`, Lecture)
  - Fri 7: Problem Set 6 23:59 (`#e11d48`, Due); Study Group 16:00 (`#0ea5e9`, Meeting)
- **Upcoming** card (clock icon `--primary`) `grid repeat(3,1fr);gap:12px` (`calendar.upcoming`): each `background:var(--surface-2)` row with 6×36 color bar:
  - Midterm — Algorithms — Mon, Mar 10 · 09:00 (`#4f46e5`)
  - Project proposal due — Wed, Mar 12 · 23:59 (`#e11d48`)
  - Guest lecture: Systems — Fri, Mar 14 · 13:00 (`#16a34a`)

### 4.13 Teacher · Discussions (`screen='discussions'`)
Header: eyebrow **"Community"**, title **"Discussions"**, search "Search threads…", CTA "New post", url `/teach/discussions`.

Grid `1.6fr 1fr;gap:16px`.
- **Left — threads** (`discussions.threads`), each card: 32×32 author tile, author 12.5px/700, `{course} · {time}` mono, "Needs reply" warn pill if `unresolved`; title 14px/700; excerpt 12.5px `--muted`; footer: replies count (chat icon) + "Reply" link.
  - JL James Lin — CS-201 · 12m ago — **Needs reply** — "Confusion about AVL rotation cases" — 8 replies
  - SP Sofia Pérez — MATH-210 · 1h ago — **Needs reply** — "Problem Set 6 — hint for Q4?" — 3 replies
  - DK Derek Khan — CS-201 · 3h ago — "Great walkthrough of traversals!" — 12 replies
  - MA Mira Adeyemi — PHYS-101 · 5h ago — "Lab 3 submission format" — 5 replies
- **Right**:
  - **Overview** card (`discussions.stats`): Open threads 12; Need a reply 3; Resolved this week 28 (values Space Grotesk 18px/700).
  - **Filter by course** card: chips (mono pills) CS-201, MATH-210, CS-150, PHYS-101; full-width "Post announcement" button.

### 4.14 Notifications panel (overlay, any role)
Opened by the header bell (`notifOpen`). Scrim `inset:0;background:rgba(6,8,15,.34);z-index:30;fadeIn .25s`. Drawer `top/right/bottom:0;width:384px;max-width:88%;z-index:31;background:var(--surface);border-left:1px solid var(--border);box-shadow:-30px 0 60px -24px rgba(0,0,0,.4);slideL .34s`.
- Header: "Notifications" 16px/800 + "3 new" primary pill, spacer, "Mark all read" link, ✕ close (32×32).
- List (`notifs`) — items per 3.23:
  - Grade posted — "Your CS-201 essay "Recursion" was graded A−." — 8m — unread — `GradeCalculated` — success
  - Certificate issued — "Your Web Systems (CS-150) certificate is ready." — 1h — unread — `CertificateIssued` — primary
  - Deadline reminder — "Quiz: Big-O Notation is due in 3 hours." — 2h — unread — `ScheduledReminder` — warn
  - Enrolled — "You were enrolled in MATH-210 Linear Algebra." — 1d — read — `LearnerEnrolled` — accent
  - New reply — "Dr. Reeve replied in the "Trees" discussion." — 1d — read — `NotificationQueued` — `#6366f1`
  - Maintenance — "Scheduled maintenance Sat 02:00–02:30 IST." — 2d — read — `System` — muted
- Footer: gear icon + "Notification settings".

---

## 5. Screens — mobile frame

**Phone bezel (prototype):** outer `width:308px;height:632px;border-radius:46px;padding:11px;background:linear-gradient(160deg,var(--bezel-edge),var(--bezel));box-shadow:var(--frame-shadow), 0 0 0 1px color-mix(bezel-edge 60%)`. Inner screen `border-radius:36px;overflow:hidden;background:var(--bg);display:flex;flex-direction:column`. Entrance `animation:phoneIn 1s cubic-bezier(.2,.7,.2,1) both .15s`.

**Status bar (prototype):** absolute top, `padding:13px 26px 6px`, 12px/700: left "9:41"; centered pill notch (96×26, `--bezel`); right signal bars + battery SVGs.

**Content viewport:** `flex:1;overflow:hidden;padding:46px 16px 78px` (top pad clears status bar, bottom pad clears tab bar).

**Bottom tab bar:** absolute bottom, `z-index:15;display:flex;justify-content:space-around;align-items:center;padding:10px 14px 22px;background:color-mix(in srgb,var(--surface) 88%, transparent);backdrop-filter:blur(12px);border-top:1px solid var(--border)`. Each tab: icon + 9.5px/700 label; active color `--primary`, inactive `--faint`. Tabs depend on role (see §7).

**Which mobile screen shows** (`phoneView`): `notif` if notifications open; else `player` when desktop screen=player, `quiz` when screen=assessment; otherwise the role home (`sHome`/`tHome`/`aHome`). So the phone is a *companion* mirroring the active desktop context.

### 5.1 Student mobile home (`pSHome`)
- Greeting row: 42×42 avatar (`me.color`, initials), "Welcome back" + first name "Maya" (16px/800), bell button (38×38, danger dot).
- **Continue card** (gradient `135deg primary→accent`, `border-radius:20px;padding:18px`): 66×66 white-stroke donut at 62% (centered "62%" white), "CONTINUE" eyebrow, course "Data Structures & Algorithms" (15px/800), lesson "AVL Trees & Balancing"; full-width white "Resume lesson" button.
- **Today** header + "Tue, Mar 4". Schedule (`sSchedule`):
  - 10 AM — Algorithms Lecture — Hall B · Room 204 — `#4f46e5` — **LIVE**
  - 2 PM — Linear Algebra Lab — Science Building · L3 — `#0ea5e9`
  - Each row: time/ampm column, 4×32 color bar, title/room, optional LIVE badge.
- **Quiz reminder banner** (`background:var(--warn-weak);border:1px solid color-mix(warn 28%)`): 40×40 warn tile (grade icon), "Quiz: Big-O Notation" 13px/800, "10 questions · due tonight", chevron.

### 5.2 Teacher mobile home (`pTHome`)
- Header: "Grading queue" / "27 to grade" (19px/800), "5 overdue" warn pill.
- Queue cards (`tQueue`, same 5 people): each card (`border-radius:15px`): 36×36 initials tile, name 13px/700, assignment 11px `--faint`, `{when}`; action row: "Grade now" (primary, flex:1) + "Skip" (ghost on `--surface-2`).

### 5.3 Admin mobile home (`pAHome`)
- Header: "Platform status" / "System" (19px/800), "● Healthy" success pill (pulsing dot).
- Health grid `1fr 1fr;gap:10px` (`aHealth`, popIn): 4 tiles — Background jobs 1,284 / Cache hit rate 96.4% / Search index Synced / API latency 82ms — value Space Grotesk 22px/700, sub mono.
- **Pending approvals** (`aApprovals`):
  - NF New faculty: D. Wallace — Teacher role · Physics dept (`#4f46e5`)
  - BC Bulk enroll: CS-201 — 48 students · Fall 2025 (`#0ea5e9`)
  - Each: 34×34 tile, name 12.5px/700, detail, 32×32 green ✓ button.

### 5.4 Player mobile (`pPlayer`)
- Top: 34×34 back button, "{player.course}" small + lesson "AVL Trees & Balancing" (14px/800).
- Video poster `aspect-ratio:16/10` (same gradient), 52×52 play button, bottom scrubber bar (elapsed 05:12 / 62% / 14:20).
- "Up next" header + outline items (`player.items`, same 5) as compact rows (`border:1px solid var(--border)`).
- Full-width "Mark complete & continue" button.

### 5.5 Quiz mobile (`pQuiz`)
- Header: "{quiz.course}" + title "Quiz: Big-O Notation" (15px/800), timer pill `12:43` (warn mono).
- "Question 3 of 10" (12px/700 `--primary`), 5px progress bar at 30%.
- Question (15px/700, same text), options A–D (B selected), Previous + "Next question" (flex:1).

### 5.6 Notifications mobile (`pNotif`)
- Header: "Inbox" / "Notifications" (18px/800), "3 new" primary pill.
- Same 6 notifs as drawer, but each as a card (`background:var(--surface);border:1px solid var(--border);box-shadow:var(--shadow)`); 34×34 icon tile, title 12.5px/700 + time, body 11.5px, unread dot 7×7.

---

## 6. Motion

Global easing of choice: `cubic-bezier(.2,.7,.2,1)` (used for frame/phone/progress/bar entrances and toggle knob). Theme transitions use `ease` (see §1d).

| Element | Animation | Duration | Delay | Notes |
|---|---|---|---|---|
| Desktop frame | `frameIn` | .9s | 0 | cubic-bezier(.2,.7,.2,1) both |
| Phone frame | `phoneIn` | 1s | .15s | cubic-bezier(.2,.7,.2,1) both |
| Stat/KPI/course/list cards | `riseIn` | .45–.55s | staggered | `ease both` |
| Hero / featured / certificate / video poster | `popIn` | .5–.6s | .05s | `ease both` |
| Horizontal progress fills | `growX` | .8–1s | .2–.3s | `transform-origin:left` |
| Bar chart bars | `growY` | .8s | — | cubic-bezier(.2,.7,.2,1), `transform-origin:bottom` |
| Donut + line/area chart | `drawRing` | 1.2s (donut) / 1.4s (line) | .2–.3s | stroke-dashoffset |
| Live status dot | `pulse` | 1.6s | — | infinite |
| Background orbs | `blob` | 18s / 22s (reverse) | — | infinite (prototype) |
| Notif scrim | `fadeIn` | .25s | — | |
| Notif drawer | `slideL` | .34s | — | cubic-bezier(.2,.7,.2,1) |
| Theme toggle knob | transform transition | .35s | — | cubic-bezier(.2,.7,.2,1) |

**Stagger pattern.** Card grids stagger via `d(i) = animation-delay:${0.04*i + 0.04}s` → 0.04s, 0.08s, 0.12s, 0.16s… (40ms step, 40ms base offset). Right-column panels use explicit delays (e.g. `.1s`, `.18s`, `.24s`).

**Replay.** The "Replay motion" button bumps a `tick` counter that is folded into `viewKey = role + '-' + screen + '-' + tick`, which is the React `key` on the frame/footer; changing it remounts so all entrance animations re-run. Implement screen entrance re-trigger on navigation similarly (key off route).

---

## 7. Roles & navigation

**Role state.** `role ∈ {student, teacher, admin}` (default `student`, overridable via `defaultRole` prop). Changing role resets to the role's home screen: `homeScreen = teacher→grading, admin→overview, else dashboard`. Theme `light|dark` toggled independently. Tenant default **"University of Northgate"**; user default **"Maya Chen"** (initials/first derived).

**Role switcher** = segmented control (3.2): Student (book) / Teacher (grade) / Admin (shield).

### Per-role sidebar nav (`navHeader` + items; badge in parens)

**Student** — header "Learn":
1. Dashboard (home) — screen `dashboard`
2. My Courses (book) — screen `player`
3. Assessments (grade) — screen `assessment`
4. Calendar (cal) — screen `calendar`
5. Certificates (cert) — screen `certificates`
6. Messages (chat) **badge 3** — opens notifications drawer (action, active when `notifOpen`)
- User chip: **Maya Chen** · "Computer Science · Y2" · `#4f46e5`.
- Mobile tabs: Home (home, active), Courses (book), Schedule (cal), Inbox (chat).

**Teacher** — header "Teach":
1. Grading (grade) **badge 27** — screen `grading`
2. Course builder (book) — screen `builder`
3. Analytics (chart) — screen `analytics`
4. Discussions (chat) **badge 3** — screen `discussions`
5. Notifications (bell) **badge 4** — drawer action
- User chip: **Dr. Alan Reeve** · "Computer Science Dept" · `#0ea5e9` (initials AR).
- Mobile tabs: Grade (grade, active), Build (book), Stats (chart), Inbox (chat).

**Admin** — header "Administer":
1. Overview (home) — screen `overview`
2. Access & roles (users) — screen `access`
3. Audit log (shield) — screen `audit`
4. Integrations (plug) — screen `integrations`
5. Notifications (bell) **badge 2** — drawer action
- User chip: **Sarah Okonkwo** · "Platform Administrator" · `#7c3aed` (initials SO).
- Mobile tabs: Overview (home, active), Users (users), System (server), Reports (report).

**Nav item styling**: default `color:var(--muted)`; active `color:var(--primary);background:var(--primary-weak);font-weight:700` (3.6). Active = `screen===key`. Action items (Messages/Notifications) are active when `notifOpen`.

**Tenant badge**: top-bar pill with success dot + tenant name (3.5). On admin Overview the eyebrow is the tenant name.

### Icon set (`I.*`, all 24×24 stroke icons, width 2.1 unless noted; from `renderVals`)
home, book, cal, grade, cert, chat, users, chart, shield, bldg, cog, report, flame, clock, star, bolt, db, search, server, play (filled), video, file, lock, checkCircle, circleO, plug, card, mail, alert, shieldCheck, bell, download, share. Each icon's exact `path d` data is in the HTML `I = {…}` map (lines ~1144–1177) — reuse those paths verbatim for fidelity (Lucide-style geometry).

---

## 8. Implementation notes & ambiguities

- **Tokens as the contract.** Implement all colors/shadows as CSS variables (web) or a theme object (RN) keyed exactly as §1; switch the whole set on `data-theme`. `color-mix(in srgb, …)` is used widely — for RN/older targets precompute the blended colors (e.g. `color-mix(primary 14%)` ≈ a 14% primary tint over transparent).
- **`em`-based letter-spacing** (`-.02em`, `.13em`) — convert relative to each element's font-size for RN.
- **Numerals use Space Grotesk**; load it and apply to every stat/KPI/big-number element, not just headings.
- **Selected/active state is data-driven** in the prototype (e.g. quiz option B hard-coded selected, course outline item 3 "current"). In the real app these derive from user state.
- **Charts are static SVG paths** computed from inline arrays (`tv`, `tan.dist`). Reproduce the geometry formulas in §3.20/§3.21 to render from real data.
- **Phone is a companion mirror** of desktop context, not an independent navigator — but for a real RN app treat each mobile screen as a standalone route; the tab bar + role determine the home.
- **`--topbar`** token is declared but the actual top bar uses `var(--surface)` for its pills; `--topbar` (translucent) appears intended for a sticky bar and can be used if you build one.
- **Unused keyframes** (`floatY`, `spin`, `shimmer`, `dashmove`) are defined but not referenced — safe to omit unless you add loading spinners/skeletons.
- **`em` dash & curly quotes** appear in copy (e.g. "A−", "tomorrow's", "Recursion") — preserve exact glyphs.
- The header **search field is display-only** (no input) in the prototype; build a real input with the per-screen placeholder text from §4.
- All `box-shadow` values with negative spread (`-12px`, `-20px`, etc.) are intentional soft drop shadows — keep them.
