---
name: "Signal Radar"
description: "Daylight institutional morning tear-sheet for solo builders triangulating live 12-pillar business opportunities."
colors:
  shell-bg: "#143328"
  shell-hover: "#1d4638"
  shell-active: "#235443"
  shell-rule: "#254f3f"
  shell-ink: "#f7f5f0"
  shell-muted: "#b2cbbd"
  shell-cta-bg: "#efe8d8"
  shell-cta-hover: "#ffffff"
  shell-cta-ink: "#122d23"
  ground: "#f5f2eb"
  rail: "#efece3"
  rail-hover: "#e7e3d8"
  sheet: "#ffffff"
  sheet-subtle: "#faf8f4"
  rule: "#dcd6c8"
  rule-strong: "#c2b9a8"
  ink: "#171a18"
  ink-2: "#3d4540"
  ink-muted: "#565f58"
  forest: "#165b42"
  forest-hover: "#114733"
  forest-deep: "#0e3828"
  forest-soft: "#e4f1ec"
  forest-line: "#b2d5c7"
  rust: "#9e3223"
  rust-soft: "#fbece9"
  rust-line: "#e4b8b0"
  ochre: "#8c5008"
  ochre-soft: "#fbf2e3"
  ochre-line: "#e4ca9a"
  cobalt: "#1c5387"
  cobalt-soft: "#eaf2fa"
  cobalt-line: "#b7cfe7"
  plum: "#643a7a"
  plum-soft: "#f3ecf7"
  plum-line: "#d4bde0"
typography:
  headline:
    fontFamily: '"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: '"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  lead:
    fontFamily: '"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: "15.5px"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  subhead:
    fontFamily: '"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: "14px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  body:
    fontFamily: '"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.58
    letterSpacing: "0em"
  label:
    fontFamily: '"Source Sans 3", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "0em"
  mono-metric:
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0em"
    fontFeature: '"tnum" 1'
  mono-code:
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
    fontFeature: '"tnum" 1'
rounded:
  sm: "6px"
  md: "10px"
  lg: "12px"
  pill: "999px"
  full: "50%"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "18px"
  xl: "24px"
  gutter: "20px"
  section: "48px"
components:
  button-primary:
    backgroundColor: "{colors.forest}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.forest-hover}"
  button-secondary:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "34px"
  button-secondary-hover:
    backgroundColor: "{colors.sheet-subtle}"
  button-shell:
    backgroundColor: "{colors.shell-bg}"
    textColor: "{colors.shell-ink}"
    rounded: "{rounded.sm}"
    padding: "0 11px"
    height: "34px"
  button-shell-hover:
    backgroundColor: "{colors.shell-hover}"
  button-shell-primary:
    backgroundColor: "{colors.shell-cta-bg}"
    textColor: "{colors.shell-cta-ink}"
    rounded: "{rounded.sm}"
    padding: "0 11px"
    height: "34px"
  button-shell-primary-hover:
    backgroundColor: "{colors.shell-cta-hover}"
  button-danger-outline:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "29px"
  button-danger-outline-hover:
    backgroundColor: "{colors.rust-soft}"
    textColor: "{colors.rust}"
  help-button:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.full}"
    size: "18px"
  help-button-active:
    backgroundColor: "{colors.forest}"
    textColor: "{colors.sheet}"
  filter-pill:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.pill}"
    padding: "0 9px"
    height: "26px"
  filter-pill-active:
    backgroundColor: "{colors.forest}"
    textColor: "{colors.sheet}"
  tag-neutral:
    backgroundColor: "{colors.sheet-subtle}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.pill}"
    padding: "3px 8px"
  input-field:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "34px"
  nav-tab:
    textColor: "{colors.shell-muted}"
    padding: "0 12px"
    height: "56px"
  nav-tab-active:
    textColor: "{colors.shell-ink}"
  index-rail:
    backgroundColor: "{colors.rail}"
    rounded: "{rounded.lg}"
    width: "370px"
  rail-row-selected:
    backgroundColor: "{colors.sheet}"
    rounded: "{rounded.md}"
    padding: "11px 12px"
  tear-sheet:
    backgroundColor: "{colors.sheet}"
    rounded: "{rounded.lg}"
    padding: "24px 28px 28px"
  help-popover:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "14px 16px"
    width: "350px"
  guide-drawer:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    width: "500px"
---

# Design System: Signal Radar

## Overview

**Creative North Star: "The Morning Tear-Sheet"**

Signal Radar is designed as an institutional morning underwriting desk for solo builders—calm, daylight-legible, and anchored in verifiable evidence rather than hype. Instead of mimicking near-black neon KPI dashboards, hero-metric card walls, or rainbow pill stacks, the interface stages three tactile paper planes under a slim deep forest-ink header: a warm newsprint-ivory ground (`#f5f2eb`), a parchment-stone ticker rail (`#efece3`), and a crisp white research tear-sheet (`#ffffff`) divided by `1px` warm ledger hairlines (`#dcd6c8`).

Every surface prioritizes rapid triage first and deep provenance on demand. A founder opens the desk, sees the live 4-stage pipeline funnel and ranked opportunity index immediately, inspects one structured dossier without competing cards, and clicks any inline `?` trigger—or opens the slide-over Field Guide—to read plain-English definitions and exact score ceilings without leaving their place.

**Key Characteristics:**
- Daylight three-plane paper hierarchy (`#f5f2eb` ground, `#efece3` rail, `#ffffff` tear-sheet) framed by a single deep forest-ink shell bar (`#143328`).
- Disciplined editorial typography pairing humanist Source Sans 3 prose with tabular JetBrains Mono figures and inline domain citations.
- Five locked semantic vector hues—Forest, Rust, Ochre, Cobalt, and Plum—carrying consistent meaning across badges, meters, tables, and filters.
- Self-explanatory domain grammar via universal `18px` `?` popovers (with dynamic per-dossier Conviction ceiling calculations) and a slide-over Field Guide drawer.
- Zero-build single-file architecture (`src/web/dashboard.ts`) with authored `2px`-stroke inline SVG icons and native browser chrome theming.

## Colors

A warm archival paper palette anchored by deep British-racing forest ink and five muted daylight-calibrated semantic vector triads (ink, soft wash, and hairline border).

### Primary

- **Shell Forest** (`--shell-bg`, `#143328`): Sticky top application bar and toast notification background; the sole dark structural band on the desk.
- **Shell Forest Hover** (`--shell-hover`, `#1d4638`): Hover background for ghost shell buttons (`.btn-shell`).
- **Shell Forest Active** (`--shell-active`, `#235443`): Brand emblem badge surface (`.brand-mark`) inside the top shell bar.
- **Shell Rule** (`--shell-rule`, `#254f3f`): Topbar bottom hairline, shell button outlines, action group divider, and narrow-screen wrapped nav separator.
- **Shell Ivory** (`--shell-ink`, `#f7f5f0`): Primary foreground text and active tab labels inside the dark forest shell and toasts (`12.57:1` on `--shell-bg`).
- **Shell Sage** (`--shell-muted`, `#b2cbbd`): Inactive navigation tab labels and count badges on dark forest chrome, tinted from shell green rather than neutral gray (`7.93:1` on `--shell-bg`).
- **Shell Parchment CTA** (`--shell-cta-bg`, `#efe8d8`): High-contrast light fill for the isolated `Run Pipeline` shell action, active nav tab bottom bar, and dark-shell `:focus-visible` ring.
- **Shell Parchment Hover** (`--shell-cta-hover`, `#ffffff`): Hover fill for `Run Pipeline` inside the dark shell.
- **Shell CTA Ink** (`--shell-cta-ink`, `#122d23`): Dark forest label ink on the Shell Parchment CTA (`12.07:1` on `--shell-cta-bg`).
- **Forest Primary** (`--forest`, `#165b42`): Primary daylight action buttons (`.btn-primary`), active filter pills, strong Conviction scores (`75–92`), Money / WTP vector indicators, active links, `OK` collector status, pillar bar fills, and `:focus-visible` outlines (`8.05:1` with white text).
- **Forest Hover** (`--forest-hover`, `#114733`): Hover fill and border for daylight primary buttons.
- **Forest Deep** (`--forest-deep`, `#0e3828`): High-contrast text inside soft forest badges, inline citations, completed job steps, active filter banner, and `::selection` (`11.20:1` on `--forest-soft`).
- **Forest Soft** (`--forest-soft`, `#e4f1ec`): Tinted wash for Money / WTP tags, strong conviction badges, inline citation chips, active filter strip, expanded pillar toggle, input focus ring (`2px`), and text selection.
- **Forest Line** (`--forest-line`, `#b2d5c7`): Hairline borders for forest tags, completed job banners, and default link underline decoration.

### Secondary

The four companion semantic vector and status families follow the identical ink / soft-wash / hairline-border triad. Note that shipped `--ochre` (`#8c5008`) and `--cobalt` (`#1c5387`) are darkened by two hex steps from the direction brief's nominal `#8E520A` and `#1D5488` to hold strong daylight contrast on both white sheets and warm parchment surfaces.

- **Editorial Rust** (`--rust`, `#9e3223`): Active Pain vector (`pain_friction`), Devil's Advocate risk bullets, high urgency pips (`4–5/5`), error banners, failed job banners, collector errors, and hover state on destructive Watchlist removal (`7.16:1` on `--sheet`, `6.23:1` on `--rust-soft`). Paired with **Rust Soft** (`--rust-soft`, `#fbece9`) and **Rust Line** (`--rust-line`, `#e4b8b0`).
- **Amber Ochre** (`--ochre`, `#8c5008`): Why Now / Timing Trigger vector (`timing_trigger`), moderate Conviction scores (`55–74`), mid urgency pips (`3/5`), queued raw-signal counters, offline `$0 Dossier Mode` dot, `Needs Key` / `Skipped` collector badges, and `Micro PAYG` cost tier (`6.43:1` on `--sheet`, `5.79:1` on `--ochre-soft`, `5.44:1` on `--rail`). Paired with **Ochre Soft** (`--ochre-soft`, `#fbf2e3`) and **Ochre Line** (`--ochre-line`, `#e4ca9a`).
- **Drafting Cobalt** (`--cobalt`, `#1c5387`): Tech Unlock / Capability Enabler vector (`capability_enabler`), early Conviction scores (`<55`), business-type tags, running job banner and active phase chips, `Ready` collector status, and `$0 Free Key` cost tier (`7.97:1` on `--sheet`, `7.05:1` on `--cobalt-soft`). Paired with **Cobalt Soft** (`--cobalt-soft`, `#eaf2fa`) and **Cobalt Line** (`--cobalt-line`, `#b7cfe7`).
- **Archival Plum** (`--plum`, `#643a7a`): Competition / Market Saturation vector (`market_saturation`) and overlapping-launch badges (`8.65:1` on `--sheet`, `7.48:1` on `--plum-soft`). Paired with **Plum Soft** (`--plum-soft`, `#f3ecf7`) and **Plum Line** (`--plum-line`, `#d4bde0`).

### Neutral

- **Newsprint Ground** (`--ground`, `#f5f2eb`): Root page canvas (`html`, `body`) behind all workspace containers.
- **Parchment Rail** (`--rail`, `#efece3`): Pipeline funnel strip, sticky left index rail (`.index-rail`), full-width view filter bars, and skeleton shimmer base.
- **Parchment Hover** (`--rail-hover`, `#e7e3d8`): Hover highlight for unselected index rail rows and pipeline funnel nodes.
- **Tear-Sheet White** (`--sheet`, `#ffffff`): Primary reading plane (`.tear-sheet`), selected rail row, full-width ledger panels (`.view-panel`), watch form card, floating portals (`#helpPopover`, `#runMenu`, `#guideDrawer`), inputs, and default buttons.
- **Sheet Subtle** (`--sheet-subtle`, `#faf8f4`): Collapsible 12-pillar tray, vector coverage strip, table headers, view toolbars, drawer header, popover formula notes, neutral tags, and table row hover tint.
- **Ledger Rule** (`--rule`, `#dcd6c8`): Standard `1px` structural border separating paper planes, two-column ledger cells, table rows, receipts, and section dividers.
- **Ledger Rule Strong** (`--rule-strong`, `#c2b9a8`): Higher-contrast `1px` border for interactive inputs, secondary buttons, filter pills, table header underlines, dashed empty states, dashed absent vector pills, score meter tracks, `?` triggers, and custom scrollbars.
- **Ink Primary** (`--ink`, `#171a18`): Headings, dossier verdicts, table primary text, and interactive button labels (`17.54:1` on `--sheet`, `15.69:1` on `--ground`, `14.85:1` on `--rail`).
- **Ink Secondary** (`--ink-2`, `#3d4540`): Analytical ledger paragraphs, risk bullets, popover copy, form labels, and neutral tag text (`9.89:1` on `--sheet`, `8.37:1` on `--rail`).
- **Ink Muted** (`--ink-muted`, `#565f58`): Metadata captions, placeholders, timestamps, receipt hostnames, table column headers, and resting `?` button glyph (`6.62:1` on `--sheet`, `6.24:1` on `--sheet-subtle`, `5.60:1` on `--rail`).

### Named Rules

**The Three-Plane Paper Rule.** Warm newsprint ground (`#f5f2eb`) carries the parchment index rail (`#efece3`) and crisp white tear-sheet (`#ffffff`); every resting surface steps one tonal plane from its backdrop and separates with a `1px` warm ledger rule (`#dcd6c8`) rather than white-on-white drop shadows.

**The Semantic Vector Lock Rule.** Each of the five Signal Vectors owns exactly one ink, soft-wash, and hairline-border triad across every view—Active Pain in Rust (`#9e3223`), Money / WTP in Forest (`#165b42`), Why Now in Ochre (`#8c5008`), Tech Unlock in Cobalt (`#1c5387`), and Competition in Plum (`#643a7a`)—and is never reassigned as decorative color.

**The Daylight Contrast Floor Rule.** Every shipped text-on-surface pairing clears WCAG AA (`≥4.5:1`), ranging from `5.44:1` (Ochre on Parchment Rail) to `17.54:1` (Ink Primary on Tear-Sheet White); on dark forest surfaces (`#143328`), secondary labels tint to Shell Sage (`#b2cbbd`, `7.93:1`) instead of flat gray.

## Typography

**Display / Body / Label-Mono Fonts:** **Source Sans 3** (loaded weights `400`, `500`, `600`, `700`, italic `400`; fallback `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`) paired with **JetBrains Mono** (loaded weights `400`, `500`, `600`; fallback `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`). Source Sans 3 provides compact institutional readability for dense analytical dossiers without display theatricality, while JetBrains Mono aligns counts, scores, timestamps, hosts, and prompt-pack Markdown with tabular numerals.

### Hierarchy

Root `html` sets `16px` (`line-height: 1.5`, `-webkit-font-smoothing: antialiased`). Because this is an Operate research desk, the scale intentionally tops out at `22px` with no hero display headline:

- **Headline** (`700`, `22px`, `line-height: 1.25`, `-0.02em` tracking, `text-wrap: balance`): Focused dossier or cluster title in `.sheet-title`.
- **Title** (`700`, `16px`, `line-height: 1.2`, `-0.015em` tracking): Topbar brand wordmark (`.brand-title`) and full-width view toolbar headers (`.view-toolbar-title`); slide-over Field Guide drawer and empty-state titles step to `17px`.
- **Lead** (`400`, `15.5px`, `line-height: 1.55`, `max-width: 72ch`): Single-sentence dossier verdict and cluster theme summary (`.sheet-verdict`).
- **Subhead** (`700`, `14px`, `line-height: 1.3`, `-0.01em` tracking): Two-column ledger field headings (`.ledger-cell h3`) and index rail header (`.rail-title`); major tear-sheet and Field Guide section headers (`.section-title`, `.guide-section h3`) use `15px` `700`, and popover titles use `14.5px` `700`.
- **Body** (`400`, `14px`, `line-height: 1.58`, `max-width: 68ch`, `overflow-wrap: anywhere`): Analytical tear-sheet paragraphs (`.ledger-body`); dense ledger sub-notes, risk lists, popover body, table cells, buttons, and form controls sit at `13.5px` (`line-height: 1.5`), and secondary rail metadata/quotes sit at `12.5px–13px`.
- **Label** (`600`, `12px`, `line-height: 1.25`): Semantic vector tags, status badges, and filter pills; table column headers (`.ledger-table th`) use `12px` `700` in `--ink-muted` without uppercase shouting.
- **Mono Metric** (`JetBrains Mono`, `600`, `13px`, `line-height: 1.2`, `font-variant-numeric: tabular-nums`): Pipeline funnel counts (`.flow-val`), conviction and triangulation scores (`.rail-score-num`), and pillar counts (`12px`).
- **Mono Code** (`JetBrains Mono`, `400`, `12px`, `line-height: 1.55`, `tabular-nums`): Copyable AI Prompt Pack viewer (`pre.prompt-code`), job elapsed timer, inline citations (`11.5px`), receipt hostnames (`11.5px`), rail rank prefixes (`11.5px`), and navigation/job step chips (`11px`, `500`).

### Named Rules

**The Tabular Ledger Rule.** Reserve JetBrains Mono strictly for measurements, scores, counts, ranks, hostnames, durations, and Prompt Pack code with `font-variant-numeric: tabular-nums`—never as decorative technical styling on headings or prose.

**The Readable Measure Rule.** Constrain dossier verdicts and verbatim quotes to `72ch` and analytical ledger paragraphs, sub-notes, and risk lists to `68ch` (`line-height: 1.55–1.58`) so copy stays scannable across `1480px` desktop viewports.

## Layout

All primary bands center within a `1480px` max-width frame with `20px` outer horizontal gutters (`16px` at `≤1280px`, `12px` at `≤680px`).

- **Vertical Chrome Stack:** Sticky `56px` top shell bar (`.topbar`, `z-index: 40`) → compact parchment 4-stage pipeline strip (`.pipeline-bar`, `8px 20px` padding) → optional collapsible 12-pillar tray (`.pillar-tray`, `14px 20px 16px` padding, grid `repeat(auto-fill, minmax(210px, 1fr))` with `8px` gap) → main workspace (`.workspace`, `padding: 18px 20px 48px`).
- **Master-Detail Workbench (Opportunities & Clusters):** `.split-desk` sets `grid-template-columns: minmax(310px, 370px) minmax(0, 1fr)` with `18px` gap and `align-items: start`. (Compared with the surface brief's nominal `36% / 64%` split, the shipped clamp at `370px` preserves extra horizontal width for the two-column analytical ledger at `1440px`.) The left `.index-rail` sticks at `top: 72px` (`max-height: calc(100vh - 92px)`) with an independent scrollable `.rail-list`.
- **Two-Column Analytical Ledger:** Inside `.tear-sheet` (`padding: 24px 28px 28px`), `.ledger-grid` splits dossier sections into two equal columns (`repeat(2, minmax(0, 1fr))`) separated by a center `1px` warm rule (`22px` inner horizontal padding on each side) and `18px` vertical cell padding.
- **Full-Width Table & Form Views:** Signals, Sources & Collectors, and Watchlists render inside `.view-panel` with a `.view-toolbar` (`14px 18px`), `.filter-bar` (`12px 18px`, `8px` gap), optional `.active-chips` strip (`8px 18px`), and horizontally scrollable `.table-wrap`. Watchlists open with `.watch-form-card` (`18px 20px`) using a 4-column `.watch-form-grid` (`minmax(210px, 260px) minmax(180px, 1fr) minmax(240px, 1.3fr) auto`, `10px` gap).
- **Responsive Breakpoints:**
  - `≤1280px`: `.topbar-inner` wraps `.main-nav` onto a full-width second row (`min-height: 44px` tabs) separated by `--shell-rule`; sticky rail offset shifts to `top: 112px` (`max-height: calc(100vh - 130px)`).
  - `≤1060px`: `.split-desk`, `.ledger-grid`, and `.watch-form-grid` collapse to single-column (`1fr`); `.index-rail` becomes static (`max-height: 360px`); `.tear-sheet` tightens to `18px 18px 22px`; `.mobile-back` ("Back to ranked list") appears.
  - `≤680px`: Outer gutters shrink to `12px`, `.top-divider` and `.btn-label-hide-sm` hide, shell buttons tighten to `0 9px` (`12.5px`), and `.receipt-row` switches from 4 columns to 2 columns with `.receipt-host` spanning the bottom line.

### Named Rules

**The Ledger-Over-Cards Rule.** Inside a white tear-sheet, divide analytical subsections with `1px` warm hairlines (`.ledger-grid`) rather than nested bordered cards; only distinct band-level elements—the tinted vector-coverage strip and the dark Prompt Pack code viewer—receive their own surface fill.

## Elevation & Depth

Resting surfaces rely entirely on tonal paper contrast (`#f5f2eb` → `#efece3` → `#ffffff`) and `1px` warm rules (`#dcd6c8`, `#c2b9a8`), carrying zero drop shadows. Depth appears only when a fixed-position overlay floats above the workspace.

**Shadow Vocabulary:**
- **Float Shadow (`--shadow-float`):** `0 14px 36px rgba(18, 34, 27, 0.18), 0 3px 8px rgba(18, 34, 27, 0.08)` — Deep forest-tinted ambient + contact shadow applied exclusively to fixed top-level portals: `#helpPopover` (`z-index: 90`), `#runMenu` (`z-index: 80`), `#guideDrawer` (`z-index: 85`), and `#toast` (`z-index: 95`).
- **Drawer Scrim (`.drawer-backdrop`):** `rgba(20, 35, 28, 0.35)` (`z-index: 84`) — Soft forest-charcoal veil behind the slide-over Field Guide drawer (`0.2s ease` opacity transition).

### Named Rules

**The Single Elevation Declaration Rule.** Resting planes declare separation with `1px` borders and no shadow; floating portals declare separation with `--shadow-float` and no outer border—never combine a `1px` frame beneath a wide ambient shadow.

**The Fixed-Portal Escape Rule.** Mount popovers (`#helpPopover`), dropdown menus (`#runMenu`), slide-over drawers (`#guideDrawer`), and toasts (`#toast`) as fixed-position body-level portals (`z-index: 80–95`) so floating surfaces never clip inside sticky or `overflow: hidden` scroll containers.

## Shapes

Controlled institutional geometry with softly rounded paper corners and crisp pill micro-indicators:

- **Corner Radii:** Three structural steps—`6px` (`--radius-sm`) for buttons, inputs, pipeline nodes, pillar cards, and popover formula notes; `10px` (`--radius-md`) for floating popovers, run menu, banners, rail rows, vector coverage band, prompt code panel, and toasts; `12px` (`--radius-lg`) for primary workspace containers (`.index-rail`, `.tear-sheet`, `.view-panel`, `.watch-form-card`, `.empty-state`). Micro-controls use `999px` pills (tags, filter pills, job step chips, `4px` meter bars, nav count badges, scrollbars) and `50%` circles (`18px` `?` triggers, `7px` status/vector dots).
- **Border Grammar:** Solid `1px` `--rule` for structural containment; solid `1px` `--rule-strong` for interactive inputs, buttons, filter pills, and table header rules; dashed `1px` `--rule-strong` for absent vectors (`.vector-pill-dim`) and empty states (`.empty-state`); dashed `1px` `--rule` for ledger sub-notes (`.ledger-sub`) and expanded signal metadata (`.signal-extra`).
- **Iconography & Browser Chrome:** All action and status icons are authored inline SVGs (`viewBox="0 0 24 24"`, `stroke-width="2"` or `2.2` on spinners/alerts, round caps and joins, `12px–16px`). Native browser surfaces are palette-themed: `caret-color: var(--forest)`, `::selection` in `--forest-soft` / `--forest-deep`, thin `8px` pill scrollbars in `--rule-strong`, `text-underline-offset: 3px` with `--forest-line` underlines, and `:focus-visible` `2px solid var(--forest)` (`outline-offset: 2px`, switching to `--shell-cta-bg` inside `.topbar`).

## Components

### Top Shell Bar & Navigation Tabs
*Quiet dark-forest command rail housing navigation, documentation, export, and an isolated pipeline trigger.*
- **Anatomy:** Sticky `56px` bar (`--shell-bg`, `1px solid --shell-rule` bottom border). Brand mark (`28px × 28px`, `7px` radius, `--shell-active` fill, `rgba(239, 232, 216, 0.22)` border) + `16px` `700` wordmark; five full-height `.nav-tab` buttons (`0 12px` padding, `14px` `500`, `--shell-muted` text) with tabular `11px` `.nav-count` pill badges (`rgba(255, 255, 255, 0.1)` fill); right `.top-actions` holding `Field Guide`, `Export .md`, a `1px × 22px` `--shell-rule` divider, `Stages` dropdown trigger, and isolated `Run Pipeline` CTA.
- **States:** `.nav-tab:hover` raises text to `--shell-ink` over `rgba(255, 255, 255, 0.05)`; `.nav-tab.active` sets `font-weight: 600`, `rgba(255, 255, 255, 0.08)` fill, `2px` bottom indicator in `--shell-cta-bg`, and `aria-current="page"`. `.run-menu` opens as a `310px` fixed portal (`--sheet`, `--radius-md`, `--shadow-float`) with `9px 10px` menu items hovering to `--rail` and disabled at `opacity: 0.5`.

### 4-Stage Pipeline Strip & 12-Pillar Coverage Tray
*Compact parchment funnel turning raw collection metrics into direct navigation and on-demand pillar filtering.*
- **Anatomy:** `.pipeline-bar` (`--rail`, `1px solid --rule` bottom) renders four clickable `.flow-node` steps (`Raw Signals → Signal Atoms → Clusters → Opportunities`) pairing `13px` `600` labels with tabular JetBrains Mono values, ochre queued sub-counts (`11.5px`), and an inline `?` trigger per stage. Right `.pipeline-meta` displays `.engine-chip` (`30px` height, `--sheet`, `7px` forest/ochre status dot) and `.btn-subtle` (`N / 12 Pillars`) toggling `.pillar-tray` (`--sheet-subtle`).
- **States:** `.flow-node:hover` lifts to `--rail-hover` with `--rule` border; `.btn-subtle[aria-expanded="true"]` fills `--forest-soft` with `--forest` border and `--forest-deep` ink; `.pillar-item` cards (`9px 11px`, `--radius-sm`, `4px` `--forest` coverage bar) highlight to `--forest-soft` with `--forest` border on hover or when active in the Signals filter.

### Universal `?` Help Popover & Slide-Over Field Guide Drawer
*Signature self-explanation system clarifying every score, vector, pillar, and pipeline stage at the exact point of need.*
- **Anatomy:** Circular `18px × 18px` `.help-btn` (`50%` radius, `--sheet`, `1px solid --rule-strong`, `11px` `700` `?` glyph in `--ink-muted`) attached to metrics, column headers, dossier fields, vector pills, and pillar tiles. Clicking opens the fixed `#helpPopover` (`min(350px, calc(100vw - 24px))`, `14px 16px` padding, `--radius-md`, `--sheet`, `--shadow-float`, `z-index: 90`) showing a `14.5px` title, `12px` forest category tag, `13.5px` plain-English explanation, optional `--sheet-subtle` formula/calculation note (`.help-pop-note` shows how the number on screen came about, such as the evidence score that caps a dossier's Conviction score), and an `Open full Field Guide →` footer trigger. `#guideDrawer` slides from the right (`min(500px, 100vw)`, `--sheet`, `--shadow-float`, `0.24s` `--ease-out`, `z-index: 85`) over `.drawer-backdrop`.
- **States & Accessibility:** `.help-btn:hover` and `[aria-expanded="true"]` invert to `--forest` fill with `#ffffff` glyph. Popover clamps to viewport bounds (`12px` pad), flips above trigger when near the bottom edge, repositions or closes on scroll/resize, toggles `inert` and `aria-hidden`, links `aria-describedby`, dismisses on outside click or `Escape`, and restores focus to its trigger (`#btnGuide` for drawer close). Transitions disable under `prefers-reduced-motion: reduce`.

### Buttons
*Crisp `6px`-radius controls scaled to `34px` default and `29px` compact heights with high-contrast forest primary emphasis.*
- **Variants:** `.btn-primary` (`--forest` fill, `#ffffff` ink, `0 12px`, `34px` height; hover `--forest-hover`); `.btn` secondary (`--sheet` fill, `1px solid --rule-strong`, `--ink`; hover `--forest` border + `--sheet-subtle` fill); `.btn-danger-outline` (transparent fill, `1px solid --rule-strong`, `--ink-2`; hover `--rust` border + `--rust-soft` fill + `--rust` ink); `.btn-sm` (`29px` height, `0 10px`, `12.5px`); `.btn-shell` (`34px`, `0 11px`, `13px`, transparent with `--shell-rule` border; hover `--shell-hover`); `.btn-shell-primary` (`--shell-cta-bg` fill, `--shell-cta-ink` text; hover `--shell-cta-hover`).
- **States:** All buttons carry `cursor: pointer`, `font-weight: 600`, `0.14s–0.15s ease` transitions, `2px` `:focus-visible` outlines, and disabled states at `opacity: 0.48–0.52` with `cursor: not-allowed` while background jobs run or required API keys are missing.

### Semantic Tags, Filter Pills & Score Meters
*Muted pill taxonomy translating vectors, saturation, conviction, and urgency at a glance without neon saturation.*
- **Anatomy:** `.tag` (`999px` radius, `3px 8px`, `12px` `600`, `1px` border) ships in neutral (`--sheet-subtle` / `--rule` / `--ink-2`) and five semantic tones (`forest`, `rust`, `ochre`, `cobalt`, `plum`). `.tag-btn` adds pointer affordance and `--forest` hover border to jump into pillar-filtered Live Signals. Absent vectors render `.vector-pill-dim` (transparent fill, `1px dashed --rule-strong`, `--ink-muted`, muted dot). `.filter-pill` (`26px` height, `0 9px`, `999px`) toggles active filter views (`--forest` fill, `#ffffff` ink).
- **Micro-Meters:** Conviction/triangulation meters (`.score-meter`) use a `46px × 4px` pill track (`--rule-strong`) filled in `forest` (`≥75`), `ochre` (`55–74`), or `cobalt` (`<55`). Signal urgency (`.urgency-bar`) renders five `6px × 11px` (`2px` radius) pips lit in `rust` (`4–5`), `ochre` (`3`), or `forest` (`1–2`) alongside a `12px` mono `N/5` ratio.

### Master-Detail Index Rail & Tear-Sheet
*Split research workbench pairing a sticky ranked ticker with a focused, noise-free editorial dossier.*
- **Index Rail (`.index-rail`):** `--rail` container (`--radius-lg`, `1px solid --rule`), sticky header (`.rail-head`, `12px 14px`) with search input and filter pills, and scrollable `.rail-list` (`6px` padding, `4px` gap). Each `.rail-row` (`11px 12px`, `--radius-md`) shows rank + 2-line clamped title, score + `4px` meter, business type or pillar/signal summary, and vector dots. Hover tints to `--rail-hover` with `--rule` border; `.selected` (`aria-pressed="true"`) elevates tonally to `--sheet` with `1px solid --forest` border. Supports `ArrowUp` / `ArrowDown` keyboard stepping when focus is outside form inputs.
- **Tear-Sheet (`.tear-sheet`):** `--sheet` container (`--radius-lg`, `1px solid --rule`, `24px 28px 28px`) featuring `.sheet-head` (title, metadata pill strip with `?` triggers, primary `Copy AI Prompt Pack` + `View Prompt` + `Cluster` actions), `.sheet-verdict` (`15.5px`), `.vector-coverage` band (`--sheet-subtle`, `11px 14px`, `--radius-md`), `.ledger-grid` (2-column hairline analysis cells with inline `.inline-cite` domain chips in `--forest-soft` inverting to `--forest` on hover), `.receipt-list` (verbatim evidence rows with collapsible "Show all N receipts" toggle), and optional expandable `.prompt-panel` (dark slate-forest code surface `#17201c` with `#101714` header bar, `#26352f` divider, and `#e4ece7` monospace text).

### Inputs, Filters & Watchlist Form
*Clean white `34px` controls with restrained forest focus halos and contextual format hints.*
- **Anatomy:** `input[type="text"]`, `input[type="search"]`, and `select` share `34px` height (`32px` for `.rail-search`), `0 10px` padding, `6px` radius, `1px solid --rule-strong`, `--sheet` fill, and `13.5px` `--ink` text (`--ink-muted` placeholders). Active signal filters summarize in an `.active-chips` forest-soft strip with a right-aligned `Clear all` action. Watchlist targets submit via `.watch-form-card` with live placeholder and `.form-hint` updates per source kind.
- **States:** Hover darkens border to `--ink-muted`; `:focus` switches border to `--forest` with a `2px` `--forest-soft` ring (`box-shadow: 0 0 0 2px var(--forest-soft)`). Form validation uses native `required` constraints plus toast feedback on missing fields or API errors.

### Ledger Tables & System Feedback
*Full-width tabular streams and non-blocking async job status chrome.*
- **Ledger Tables (`.ledger-table`):** Full-width collapsed table inside `.view-panel` (`--sheet`, `--radius-lg`, `1px solid --rule`). Headers use `--sheet-subtle`, `10px 14px` padding, `12px` `700` `--ink-muted`, and `1px solid --rule-strong` bottom border; cells use `12px 14px`, `13.5px`, `1px solid --rule` dividers. Clickable signal rows hover to `--sheet-subtle` and expand `.signal-extra` beneath a `1px dashed --rule` divider.
- **Job Banner, Error, Empty, Loading & Toast States:** `.job-banner` (`10px 14px`, `--radius-md`) tracks live `202 Accepted` / `409 Conflict` background jobs in Cobalt (running + `0.9s` SVG spinner + mono phase chips + elapsed clock), Forest (`.done`, auto-hides after `12s` with dismiss button), or Rust (`.failed`). `.error-banner` renders inline `role="alert"` recovery with a `Retry` button (`--rust-soft` / `--rust-line` / `--rust`). `.empty-state` uses `48px 24px` centered copy inside a `1px dashed --rule-strong` `--sheet` box with a primary action button. Initial loads render `.skel` shimmer blocks (`1.4s` gradient between `--rail` and `--sheet-subtle`, static under `prefers-reduced-motion`). `.toast` floats at `bottom: 20px; right: 20px` (`z-index: 95`, `--shell-bg`, `--shell-ink`, `--shadow-float`) for `3.5s`.

## Do's and Don'ts

### Do:
- **Do** preserve the three daylight paper planes (`#f5f2eb` ground, `#efece3` rail, `#ffffff` tear-sheet) framed by the single `#143328` forest-ink shell header.
- **Do** lock each Signal Vector to its assigned ink/tint/border triad (`#9e3223` Active Pain, `#165b42` Money / WTP, `#8c5008` Why Now, `#1c5387` Tech Unlock, `#643a7a` Competition) across every tab and table.
- **Do** pair every domain metric, score, stage, and vector with plain-English labeling and a `data-help` `?` trigger backed by `HELP_DOCS` and the Field Guide drawer.
- **Do** separate resting containers with `1px` warm hairlines (`#dcd6c8` / `#c2b9a8`) and reserve `--shadow-float` strictly for borderless fixed portals (`z-index: 80–95`).
- **Do** format every score, count, timestamp, duration, and hostname with JetBrains Mono (`400`, `500`, or `600`) and `font-variant-numeric: tabular-nums`.
- **Do** constrain analytical dossier copy to `68ch–72ch` and keep all icons as `2px`-stroke inline SVGs within the zero-build single-file `src/web/dashboard.ts` surface.

### Don't:
- **Don't** revert to a near-black neon analytics dashboard, hero-metric KPI card wall, or rainbow pill grid; keep dark surfaces limited to the `#143328` top shell, `#143328` toast, and `#17201c` Prompt Pack code viewer.
- **Don't** nest bordered cards for prose sections inside `.tear-sheet`; divide analytical fields with `1px solid #dcd6c8` hairline rules (`.ledger-grid`) and keep filled bands strictly for `.vector-coverage` and `.prompt-panel`.
- **Don't** pair a `1px` outer border with `--shadow-float` on floating overlays, or add drop shadows to resting rails, panels, or tables.
- **Don't** add eyebrow or kicker labels above headings, one-sided accent stripes on rounded boxes, or emoji/Unicode glyphs in place of `2px`-stroke inline SVG action icons.
- **Don't** tint secondary text on `#143328` dark forest surfaces with neutral gray; use `#b2cbbd` Shell Sage so contrast stays above `7:1`.
- **Don't** set `font-weight: 700` on JetBrains Mono numerals when only `400`, `500`, and `600` are loaded, and don't use monospace as decorative styling on prose headings.
- **Don't** introduce a frontend bundler, external icon package, or CSS framework that breaks single-file Hono / Cloudflare Workers delivery in `src/web/dashboard.ts`.
