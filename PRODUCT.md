# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary user: a solo builder / indie founder hunting for their next viable product or business idea. When opening Signal Radar, they want to scan top ranked opportunities, verify whether the underlying real-world evidence holds up, inspect supporting clusters or raw signals when needed, run or monitor collectors and custom watchlists, and copy an AI Prompt Pack or export a Markdown report to act on the strongest ideas.

## Product Purpose

Signal Radar continuously aggregates live real-world signals across 12 independent context pillars, extracts structured signal atoms across 5 vectors, triangulates cross-pillar convergence into clusters, checks launch saturation, and produces ranked Opportunity Dossiers (via optional LLM synthesis or $0 deterministic evidence dossiers with ready-to-paste AI Prompt Packs). Success means a solo founder can open the dashboard, immediately understand what every number, score, stage, and label means without decoding internal jargon, judge whether an opportunity is backed by real evidence, and leave with a concrete direction or Prompt Pack.

## Positioning

Cross-vector triangulation across 12 orthogonal live data pillars (community pain, marketplace reviews, dev friction, commercial demand, hiring spend, regulatory filings, government RFPs, corporate capital, civic complaints, macro formation, science/patents, and event/pricing monitors) running out of the box at $0/month with zero API keys, spanning any business model (not only SaaS), and anchored in verbatim source receipts and saturation checks instead of generic AI-brainstormed ideas.

## Operating Context

- Delivered as a single self-contained HTML response (`renderDashboardHtml()` in `src/web/dashboard.ts`) served by a Hono app (`src/server/app.ts`).
- Runs identically on local Node 22+ (`node:sqlite` + Croner) / Docker or Cloudflare Workers + D1 + Cloudflare Workflows + Cron Triggers.
- Communicates with existing REST endpoints: `/api/overview`, `/api/opportunities`, `/api/clusters`, `/api/signals`, `/api/sources`, `/api/watch-targets`, `/api/jobs/current`, `/api/run/{collect,analyze,pipeline}`, `/api/export/markdown`, and `/api/health`.
- Background pipeline jobs return `202 Accepted` (or `409 Conflict` when another job is already running) and progress through phases (`queued`, `collecting`, `extracting`, `triangulating`, `synthesizing`, `done`) tracked by polling `/api/jobs/current`.
- Supports optional HTTP Basic Auth (`DASHBOARD_PASSWORD`) via `credentials: 'same-origin'`.

## Capabilities and Constraints

- **Deployment constraint (confirmed):** Keep single-file Hono / Cloudflare Workers compatibility with no extra frontend build pipeline, and preserve all existing REST APIs, actions, and underlying features (Opportunities, Clusters, Signals, Sources & Collectors, Custom Watchlists, pipeline run triggers, Markdown export, Prompt Pack copy/view, and single-collector triggers).
- **Domain mechanics to represent accurately:**
  - **4-stage pipeline:** Raw Signals → Signal Atoms → Triangulated Clusters → Opportunity Dossiers.
  - **12 Context Pillars:** `1_direct_pain` through `12_events_monitors` (metadata from `PILLAR_META` in `src/types.ts`).
  - **5 Signal Vectors:** `pain_friction` (Active Pain), `willingness_to_pay` (Willingness to Pay), `timing_trigger` (Timing / Trigger), `capability_enabler` (Capability Enabler), `market_saturation` (Market Saturation).
  - **Triangulation Score:** Weighted score rewarding independent pillars (+18 each), distinct sources (+6 each), distinct vectors (+14 each), volume (up to +18), urgency (+4 × avg), and cross-vector bonuses (Pain+WTP +16, Pain+Trigger +12, Pain+Enabler +12, 3+ vector convergence +14); penalized (×0.4) for saturation-only clusters.
  - **Conviction Score (0–100):** Evidence-capped confidence score (max ceiling 92; capped at ≤72 when both Pain and WTP are missing, ≤82 when one is missing, ≤68 for 1 pillar, ≤70 for 1 source, ≤66 for ≤2 signals).
  - **Urgency Score (1–5):** Signal-level urgency rating on extracted atoms.
  - **Collector cost tiers:** `$0 Zero-Key` (`free_no_key`), `$0 Free Key` (`free_key`), `Micro PAYG ($1–$5)` (`micro_payg`).
  - **Synthesis modes:** `llm` (AI Synthesized) vs `dossier_pack` ($0 Evidence Dossier + Prompt Pack).
- **Open decision (user skipped terminology question):** Exact balance between replacing internal terms with plain English vs keeping original terms verbatim; per the user's brief ("half the times I don't know what I'm looking at so add question marks and stuff so I can see what something means"), pair clear plain-English framing with accessible `?` explanations for every domain term, score, and pipeline stage.

## Brand Commitments

- Name: **Signal Radar**.
- Voice: direct, analytical, honest about evidence quality and risks — no hype or invented claims.

## Evidence on Hand

- Local SQLite database at `data/signal-radar.db` with 1,127 raw items, 1,127 extracted signal atoms, 25 triangulated clusters, 10 LLM-synthesized opportunity dossiers, 4 watch targets, and 88 collector runs.
- Exported Markdown report at `exports/opportunities-2026-12-13.md`.
- Research and collector catalogs at `docs/sources-catalog.json` and `docs/dynamic-context-atlas.md`.
- Do not fabricate opportunities, scores, metrics, or source receipts; all dashboard data comes from live API responses.

## Product Principles

1. **Evidence before opinion:** Every opportunity traces visibly to verbatim quotes, source URLs, saturation checks, and explicit devil's-advocate risks.
2. **Self-explanatory at point of need:** Every score, pipeline stage, vector, pillar, and action explains itself directly via clear labels and `?` help popovers so the user never has to guess what they are looking at.
3. **Triage first, inspect deeply on demand:** Let a solo founder scan and compare opportunities rapidly before expanding full theses, evidence receipts, or prompt packs.
4. **Honest about coverage and cost:** Distinguish AI-synthesized dossiers from $0 evidence packs, free zero-key collectors from key-gated or PAYG ones, and strong multi-pillar convergence from thin or saturated clusters.
5. **Zero-bloat runtime:** Stay fast, self-contained, and deployable on Node or Cloudflare Workers without adding a frontend build step.
