# 📡 Signal Radar

**12-Pillar Real-Time Dynamic Context Aggregator, Signal Triangulator & AI Product Ideation Engine** built in TypeScript — runs natively on **Cloudflare Workers + D1 + Workflows + Workers AI** ($5/mo Workers Paid) or locally on **Node 22+ / Docker** (`node:sqlite`, Hono, Croner).

Works **100% out of the box at $0/month with ZERO API keys** across **all 12 context pillars** and **every kind of business** (B2B SaaS, local trades/SMB, healthcare, fintech, e-commerce, real estate/construction, automotive/logistics, GovCon, hardware/IoT, creator/gaming, deep-tech).

---

## Why This Exists

Asking an AI cold for a business idea produces generic clichés. Great opportunities sit where **four independent real-time vectors converge**:

> **Active Pain** × **Willingness-to-Pay Proof** × **Timing / Trigger Event** × **New Capability Enabler**

Signal Radar v2 continuously harvests high-intent signals across 12 orthogonal pillars (1–3★ B2B App Store / WordPress / Atlassian / Firefox reviews, n8n glue workflows, Bluesky/HN/Reddit pain queries, CFPB complaint spikes, SEC Form D filings, Hugging Face Daily Papers, pricing-page diffs, hiring-for-manual-ops, and regulatory triggers), then runs a **5-stage Quality Engine**:

1. **Noise Gate & JTBD Extraction** — drops pop-culture/sports/promo noise before spending tokens and extracts structured *Job-to-be-Done*, *Broken Constraint*, *Current Workaround*, *Buyer Type*, *Pain Frequency*, and *Jurisdiction*.
2. **Semantic Clustering + Anti-Mashup Auditor** — pairs cached semantic embeddings (free Cloudflare Workers AI `@cf/baai/bge-base-en-v1.5` or OpenRouter/OpenAI/TF-IDF fallback) with order-independent agglomerative clustering, cross-jurisdiction guards, and an LLM coherence audit.
3. **Divergent 3-Wedge Synthesis** — generates 3 candidate product wedges per cluster (micro-tool, workflow automation, vertical AI), selects the sharpest winner, checks real market saturation (`open_wedge` / `incumbent_gap` / `crowded_clones`), and builds a 48-hour validation plan.
4. **Independent Adversarial Critic & YC Tarpit Check** — scores every idea on a **6-axis Scorecard** (Pain Acuity, Buyer & WTP, Distribution Wedge, Timing, Defensibility, Evidence Coherence) and quarantines weak or tarpit ideas automatically.
5. **Longitudinal Memory & Founder Idea Lens** — tracks recurring ideas across runs via delta caching (unchanged clusters cost $0), preserves `Shortlisted` / `Dismissed` triage decisions across re-clusters, and steers synthesis with your custom **Founder Idea Lens**.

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

## MCP Server (Claude, Cursor & other agents)

The app serves an MCP endpoint (Streamable HTTP, stateless) at `/mcp`, on both Node and Cloudflare Workers:

```bash
claude mcp add --transport http signal-radar http://localhost:3847/mcp
# With DASHBOARD_PASSWORD set:
claude mcp add --transport http signal-radar https://<your-host>/mcp --header "Authorization: Bearer <password>"
```

- **Read:** `get_overview`, `list_opportunities`, `get_opportunity`, `search_signals`, `list_clusters`, `list_sources`, `get_idea_lens`, `export_markdown`, `list_watch_targets`
- **Write:** `add_watch_target`, `delete_watch_target`

Pipeline runs are not exposed, so an agent cannot trigger LLM spend. The endpoint uses the same auth as the dashboard: without `DASHBOARD_PASSWORD` it is open to anyone who can reach the server. Clients must be able to send a custom header; OAuth is not supported.

---

## Optional Upgrades (Zero $30–$50 Subscriptions)

Copy `.env.example` to `.env` and enable only what you want:

### $0 Free Upgrades
- **Auto AI Synthesis:** `GEMINI_API_KEY` (Google AI Studio free tier), `OPENROUTER_API_KEY` (free models), or local `OLLAMA_MODEL`
- **Extra Free APIs:** `GITHUB_TOKEN`, `SAM_GOV_API_KEY`, `REGULATIONS_GOV_API_KEY`, `YOUTUBE_API_KEY`
- **Free Push Digests:** `DISCORD_WEBHOOK_URL`, `SLACK_WEBHOOK_URL`, or `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`

### LLM Cost Controls (~$9–$11/mo Recommended Setup)
- `LLM_EXTRACT_MODEL` (`openai/gpt-4.1-mini`) / `LLM_SYNTH_MODEL` & `LLM_CRITIC_MODEL` (`anthropic/claude-sonnet-4`) — use a fast cheap model for bulk extraction & cluster auditing, and a frontier model only for the top dossiers & independent adversarial critic
- `LLM_EMBED_MODEL` — on Cloudflare Workers, embeddings automatically use the **$0 free Workers AI binding** (`@cf/baai/bge-base-en-v1.5`); locally, defaults to `openai/text-embedding-3-small` when an API key is set or clean TF-IDF at $0
- **Delta caching** — unchanged clusters (`cluster_hash`) skip re-synthesis and critic LLM calls automatically, cutting recurring run costs by 50–70%
- `LLM_EXTRACT_MODE=heuristic` — keep extraction at $0 and pay only for synthesis
- `MAX_LLM_CALLS_PER_RUN` (default `90`) — hard per-run cap across extraction, auditing, synthesis, and critic; anything over budget falls back cleanly to the $0 heuristic/prompt pack
- Transient LLM failures (429/5xx/timeouts) retry with exponential backoff + jitter; deterministic 4xx errors fail fast without burning credits

### Optional $0 Free-Tier / Pay-As-You-Go Power-Ups
- `SERPER_API_KEY` — 2,500 free Google queries, then ~$1/1,000 (G2/Capterra/Shopify/Canny/Reddit pain-dorks + live SERP saturation check)
- `APIFY_TOKEN` — $5/mo free platform credit (`apify_b2b_reviews` pulls G2/Capterra/Trustpilot 1–3★ B2B reviews within the free tier)
- `SORSA_API_KEY` — optional X search via Sorsa. Use a new Sorsa key. Each search can incur a charge.
- `EXA_API_KEY` — ~2,500 free Lite semantic searches/month

---

## Deploy to Cloudflare Workers + D1 + Workflows + Workers AI (~$9–$11/mo)

Signal Radar runs natively on Cloudflare with **zero servers or persistent volumes to manage**:
- **Workers + Hono** (`src/worker.ts`) serves the Morning Tear-Sheet dashboard and REST API globally over HTTPS
- **Cloudflare D1** (`migrations/0001_init.sql` + `migrations/0002_quality_engine.sql`) stores raw signals, JTBD atoms, cached embeddings, clusters, longitudinal dossiers, watchlists, idea lens, and source overrides
- **Cloudflare Workers AI** (`env.AI`) computes `@cf/baai/bge-base-en-v1.5` semantic embeddings inside the $0 daily free allowance
- **Cloudflare Workflows** (`src/workflow.ts`) executes the multi-minute pipeline in durable, auto-retried steps (`collect` → `extract` → `triangulate` → `synthesize` + `critic`)
- **Cron Triggers** (`wrangler.jsonc`) runs **Mon / Wed / Fri at `08:00 UTC`** (`0 8 * * 1,3,5`), keeping OpenRouter spend around ~$4–$6/mo on top of the $5/mo Workers Paid plan

```bash
# 1. Authenticate Wrangler (once)
npx wrangler login

# 2. Create the D1 database (skip if already created) and paste database_id into wrangler.jsonc
npx wrangler d1 create signal-radar

# 3. Apply D1 migrations remotely (0001_init.sql + 0002_quality_engine.sql)
npm run cf:migrate:remote

# 4. Set required secrets (never stored in wrangler.jsonc)
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler secret put DASHBOARD_PASSWORD
# Optional ($0 free-tier boosters):
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put SERPER_API_KEY
npx wrangler secret put APIFY_TOKEN
npx wrangler secret put DISCORD_WEBHOOK_URL   # or TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID

# 5. Deploy Worker + Workflow + Workers AI binding + Mon/Wed/Fri Cron Trigger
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

Zero external databases needed (uses Node 22's built-in `node:sqlite` with WAL mode on a persistent volume; legacy v1 databases auto-upgrade to v2 safely on boot):

```bash
docker build -t signal-radar .
docker run -p 3847:3847 -v signal-radar-data:/app/data --env-file .env signal-radar
```

Production notes:
- **Set `DASHBOARD_PASSWORD` before exposing the app publicly.** Browsers get an HTTP Basic Auth prompt (user `DASHBOARD_USER`, default `admin`); scripts can send `Authorization: Bearer <password>`. `GET /api/health` stays open but returns only `{"ok":true}` without credentials, so platform health checks keep working.
- The container runs as the non-root `node` user (uid 1000) with a built-in `HEALTHCHECK`. If you bind-mount a host directory instead of a named volume, make sure it is writable by uid 1000.
- `POST /api/run/{collect,analyze,pipeline}` return `202 Accepted` immediately and run in the background (no proxy 502/504 timeouts); poll `GET /api/jobs/current`. Add `?sync=true` (or `{"sync": true}`) to block until completion from scripts.
- `SIGTERM`/`SIGINT` stop the cron, close the HTTP server, give a running job up to `SHUTDOWN_GRACE_MS` (default 10s) and close SQLite cleanly.
- Default `CRON_SCHEDULE` is Mon/Wed/Fri at `08:00` (`0 8 * * 1,3,5`, server timezone).

See [docs/dynamic-context-atlas.md](docs/dynamic-context-atlas.md) and [docs/sources-catalog.json](docs/sources-catalog.json) for the full research catalog.
