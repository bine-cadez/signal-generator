---
version: 1
slug: "src-web-dashboard-ts"
primary_target: "src/web/dashboard.ts"
related_targets: []
---

# Surface Brief: Signal Radar Dashboard

- **Scope:** `src/web/dashboard.ts` (primary interactive web dashboard served at `GET /` by `src/server/app.ts`)
- **Mode:** Operate
- **Audience:** Solo builder / indie founder reviewing business opportunities during a 5–15 minute morning or daytime desk check-in.
- **Job:** Scan ranked opportunities quickly without a wall of text, understand every score, vector, pillar, and pipeline stage on demand via `?` help popovers, inspect one dossier deeply with its verbatim receipts and devil's-advocate risks, copy an AI Prompt Pack or export Markdown, and drill into Clusters, Live Signals, Sources, and Watchlists or trigger pipeline runs cleanly.
- **Proof:** Live data from `/api/overview`, `/api/opportunities`, `/api/clusters`, `/api/signals`, `/api/sources`, `/api/watch-targets`, and `/api/jobs/current` (backed locally by 1,127 raw items, 1,127 atoms, 25 clusters, 10 dossiers, 4 watch targets).
- **Constraints:** Single self-contained HTML response in `src/web/dashboard.ts` with zero frontend build step; full Node + Cloudflare Workers compatibility; preserve all REST API contracts, HTTP Basic Auth compatibility, async job polling + 409 handling, Markdown export, Prompt Pack copy/view, single-collector runs, signal filtering, and watch-target CRUD.

## Direction contract

- **THESIS:** Signal Radar is an institutional morning underwriting desk for solo builders—refusing the near-black neon KPI-and-rainbow-pill analytics dashboard in favor of a calm daylight research tear-sheet where every score, vector, pillar, and pipeline step explains itself in place.
- **OWN-WORLD:** Deep forest-ink shell header (`#143328`), warm newsprint-ivory ground (`#F5F2EB`), parchment-stone index rail (`#EFECE3`), crisp white tear-sheet reading plane (`#FFFFFF`), 1px warm ledger hairlines (`#DCD6C8`), forest-green (`#165B42`) conviction/action ink, editorial rust (`#9E3223`) pain/risk ink, and disciplined semantic vector hues (ochre `#8E520A`, cobalt `#1D5488`, plum `#643A7A`) set in Source Sans 3 with tabular JetBrains Mono numerals.
- **STORY:** The founder opens the page, sees the 4-stage pipeline flow and ranked opportunity index immediately, clicks any `?` mark to grasp how Conviction, Triangulation, Vectors, or Pillars work, selects one opportunity to read its structured tear-sheet and verbatim receipts without noise, and copies its Prompt Pack, exports Markdown, or runs a fresh sweep.
- **FIRST VIEWPORT:** Slim deep forest-ink top bar housing the brand, 5 section tabs, Field Guide (`?`) toggle, and isolated Run Pipeline primary CTA; beneath it a compact 4-stage pipeline ledger strip (`Raw → Atoms → Clusters → Dossiers` with `?` help triggers and collapsible 12-pillar coverage drawer); below that a split master-detail workbench (`36%` ranked opportunity ticker rail on the left with conviction meter bars, `64%` focused single-dossier white tear-sheet on the right with primary `Copy AI Prompt Pack` action visible above the fold).
- **FORM:** Morning Equity Research Sheet ("Morning Tear-Sheet"), Candidate 1 of 7 (Impeccable's Pick, selected by the user), seed:5120933bdc93924e.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
