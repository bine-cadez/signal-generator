# 📡 Signal Radar

**12-Pillar Real-Time Dynamic Context Aggregator, Signal Triangulator & AI Product Ideation Engine** built in TypeScript — runs natively on **Cloudflare Workers + D1 + Workflows** ($5/mo Workers Paid) or locally on **Node 22+ / Docker** (`node:sqlite`, Hono, Croner).

Works **100% out of the box at $0/month with ZERO API keys** across **all 12 context pillars** and **every kind of business** (B2B SaaS, local trades/SMB, healthcare, fintech, e-commerce, real estate/construction, automotive/logistics, GovCon, hardware/IoT, creator/gaming, deep-tech).

---

## Why This Exists

Asking an AI cold for a business idea produces generic clichés. Great opportunities sit where **four independent real-time vectors converge**:

> **Active Pain** × **Willingness-to-Pay Proof** × **Timing / Trigger Event** × **New Capability Enabler**

Signal Radar continuously harvests live data across 12 orthogonal pillars, extracts atomic structured signals, clusters them via TF-IDF + entity/industry graphs, scores **cross-pillar convergence**, checks launch saturation, and outputs ranked **Opportunity Dossiers** (auto-synthesized via any LLM or as ready-to-paste **Prompt Packs** at $0).

---

## Quick Start ($0, Zero Keys)

```bash
npm install
npm run pipeline    # Collect live data across all 12 pillars -> extract -> triangulate -> build dossiers
npm run dev         # Open interactive dashboard at http://localhost:3847
```

## CLI Commands

- `npm run sources` — List all collectors, cost tiers, and configured status
- `npm run collect` — Run live collectors (`--pillar=1_direct_pain` or `--collector=hn_algolia,cfpb_complaints`)
- `npm run extract` — Extract structured signal atoms from raw items (`-- --reextract-heuristic [--limit=N]` upgrades existing heuristic atoms to LLM atoms)
- `npm run triangulate` — Cluster and score cross-pillar convergence
- `npm run synthesize` — Generate ranked Opportunity Dossiers & Prompt Packs
- `npm run pipeline` — Full end-to-end run + Markdown export (`--notify` sends Discord/Slack/Telegram digest)
- `npm run export` — Export latest dossiers to `exports/opportunities-YYYY-MM-DD.md`
- `npm test` — Run Vitest test suite

---

## Optional Upgrades (Zero $30–$50 Subscriptions)

Copy `.env.example` to `.env` and enable only what you want:

### $0 Free Upgrades
- **Auto AI Synthesis:** `GEMINI_API_KEY` (Google AI Studio free tier), `OPENROUTER_API_KEY` (free models), or local `OLLAMA_MODEL`
- **Extra Free APIs:** `GITHUB_TOKEN`, `SAM_GOV_API_KEY`, `REGULATIONS_GOV_API_KEY`, `YOUTUBE_API_KEY`
- **Free Push Digests:** `DISCORD_WEBHOOK_URL`, `SLACK_WEBHOOK_URL`, or `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`

### LLM Cost Controls
- `LLM_EXTRACT_MODEL` / `LLM_SYNTH_MODEL` — use a cheap model for bulk extraction and a stronger one for the ~10 dossier syntheses (both default to `LLM_MODEL`)
- `LLM_EXTRACT_MODE=heuristic` — keep extraction at $0 and pay only for synthesis
- `MAX_LLM_CALLS_PER_RUN` (default `80`) — hard per-run cap across extraction + synthesis; anything over budget falls back to the $0 heuristic/dossier pack
- Transient LLM failures (429/5xx/timeouts) retry with exponential backoff + jitter; deterministic 4xx errors fail fast without burning credits

### Optional $1–$5 Pay-As-You-Go Power-Ups
- `SERPER_API_KEY` — 2,500 free queries, then ~$1/1,000 (Canny/Reddit Google pain-dorks + live SERP saturation check)
- `TWITTERAPI_IO_KEY` — ~$0.15 per 1,000 tweets (33× cheaper than X official API)
- `EXA_API_KEY` — ~2,500 free Lite semantic searches/month

---

## Deploy to Cloudflare Workers + D1 + Workflows ($5/mo Workers Paid)

Signal Radar runs natively on Cloudflare with **zero servers or persistent volumes to manage**:
- **Workers + Hono** (`src/worker.ts`) serves the dashboard and REST API globally over HTTPS
- **Cloudflare D1** (`migrations/0001_init.sql`) stores raw signals, atoms, clusters, dossiers, watchlists, and job status
- **Cloudflare Workflows** (`src/workflow.ts`) executes the multi-minute pipeline in durable, auto-retried steps (`collect` → `extract` → `triangulate` → `synthesize`)
- **Cron Triggers** (`wrangler.jsonc`) runs daily at `08:00 UTC` automatically

```bash
# 1. Authenticate Wrangler (once)
npx wrangler login

# 2. Create the D1 database and paste the printed database_id into wrangler.jsonc
npx wrangler d1 create signal-radar

# 3. Apply the SQLite/D1 schema remotely
npm run cf:migrate:remote

# 4. Set required secrets (never stored in wrangler.jsonc)
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler secret put DASHBOARD_PASSWORD
# Optional ($0):
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put DISCORD_WEBHOOK_URL   # or TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID

# 5. Deploy Worker + Workflow + Cron Trigger
npm run cf:deploy
```

Local Cloudflare dev (Miniflare D1 + Workflows):
```bash
npm run cf:migrate:local
# Put local secrets in .dev.vars (gitignored), then:
npm run cf:dev
```

---

## Alternative: Docker / VPS Deployment

Zero external databases needed (uses Node 22's built-in `node:sqlite` with WAL mode on a persistent volume):

```bash
docker build -t signal-radar .
docker run -p 3847:3847 -v signal-radar-data:/app/data --env-file .env signal-radar
```

Production notes:
- **Set `DASHBOARD_PASSWORD` before exposing the app publicly.** Browsers get an HTTP Basic Auth prompt (user `DASHBOARD_USER`, default `admin`); scripts can send `Authorization: Bearer <password>`. `GET /api/health` stays open but returns only `{"ok":true}` without credentials, so platform health checks keep working.
- The container runs as the non-root `node` user (uid 1000) with a built-in `HEALTHCHECK`. If you bind-mount a host directory instead of a named volume, make sure it is writable by uid 1000.
- `POST /api/run/{collect,analyze,pipeline}` return `202 Accepted` immediately and run in the background (no proxy 502/504 timeouts); poll `GET /api/jobs/current`. Add `?sync=true` (or `{"sync": true}`) to block until completion from scripts.
- `SIGTERM`/`SIGINT` stop the cron, close the HTTP server, give a running job up to `SHUTDOWN_GRACE_MS` (default 10s) and close SQLite cleanly.
- Default `CRON_SCHEDULE` is once daily (`0 8 * * *`, server timezone).

See [docs/dynamic-context-atlas.md](docs/dynamic-context-atlas.md) and [docs/sources-catalog.json](docs/sources-catalog.json) for the full research catalog.
