# 📡 Signal Radar

Finds problems that people demonstrably have with products they pay for, and drafts business ideas for the best ones. Built in TypeScript; runs on **Cloudflare Workers + D1 + Workflows** or on **Node 22+ / Docker** (`node:sqlite`, Hono, Croner).

It is the first step of a research pipeline: agents take the proven problems over MCP and turn them into a ranked shortlist. [docs/PIPELINE.md](docs/PIPELINE.md) explains the stages, the rules and the evidence behind them.

---

## How It Works

Asking an AI for a business idea produces clichés. Collecting complaints is not enough either: they may come from one loud person, or from people who would never pay. So the radar checks the evidence first and writes ideas last.

1. **Collect.** 21 of 54 sources are on by default, 16 of them without any key: feature requests on public idea boards (Jira, Asana, n8n, Glide, Coda, Ghost and more), reviews of paid apps, forums of business products, and marketplace prices. The rest, such as job ads, filings and research papers, can be switched on in the dashboard.
2. **Read.** A model picks the statements of people with a problem. Code keeps a quote only if it is on the page word for word, counts every person once and leaves out vendors.
3. **Group.** Statements about the same specific problem become a theme. Being about the same product is not enough.
4. **Check.** A theme needs at least 3 people (5 votes count as one), a paid product or a stated payment, a recent statement by a customer, a vendor who is not already solving it, and somebody else who could. Everything else is set aside with the reason, before any expensive model is called.
5. **Write and attack.** One model writes the idea, a stronger one tries to destroy it. The radar searches the marketplaces for rivals, and ideas with a fatal flaw are quarantined together with the argument.
6. **Remember.** Themes keep their identity between runs. Unchanged ones cost nothing, requests are read again until the vendor settles them, and what you shortlist or dismiss stays that way.

A problem whose idea was rejected stays on the list of proven problems. The research pipeline gets it together with the reason, and can look for a better answer.

---

## Quick Start

```bash
npm install
cp .env.example .env   # add one LLM key, e.g. OPENROUTER_API_KEY
npm run doctor         # checks models, keys and sources without spending anything
npm run pipeline       # collect, read, group, check, write: about 5 minutes and $1
npm run dev            # dashboard at http://localhost:3847
```

Collecting works without any key. Without an LLM, items are only grouped by similar wording, and no ideas are written.

## CLI Commands

- `npm run doctor` — Check models, keys and sources, and show what failed last time
- `npm run prompt -- <stage>` — Print the complete prompt for a research stage, with the evidence in it (`--problems=1,2`, `--limit=5`)
- `npm run sources` — List all collectors, cost tiers, and configured status
- `npm run collect` — Run live collectors (`--pillar=1_direct_pain` or `--collector=hn_algolia,cfpb_complaints`)
- `npm run extract` — Extract structured signal atoms from raw items (`-- --reextract-heuristic [--limit=N]` upgrades existing heuristic atoms to LLM atoms)
- `npm run triangulate` — Group statements into problems and check the evidence
- `npm run synthesize` — Write and attack ideas for the best problems (`-- --force` rewrites all)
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

- **Research pipeline:** `get_pipeline_guide`, `list_problems`, `get_stage_prompt`, `list_paid_products`, `submit_evidence`, `record_stage_result`, and the prompt `find_business_ideas`
- **Read:** `get_overview`, `list_opportunities`, `get_opportunity`, `search_signals`, `list_clusters`, `list_sources`, `get_idea_lens`, `export_markdown`, `list_watch_targets`
- **Write:** `add_watch_target`, `delete_watch_target`

Radar runs are not exposed, so an agent cannot trigger LLM spend. `submit_evidence` opens the pages it is given, and with `SERPER_API_KEY` it also asks Google when a page blocks it. The endpoint uses the same auth as the dashboard: without `DASHBOARD_PASSWORD` it is open to anyone who can reach the server. Clients must be able to send a custom header; OAuth is not supported.

---

## Optional Upgrades (Zero $30–$50 Subscriptions)

Copy `.env.example` to `.env` and enable only what you want:

### $0 Free Upgrades
- **Other LLM providers:** `GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or a local `OLLAMA_MODEL`
- **Extra Free APIs:** `GITHUB_TOKEN`, `SAM_GOV_API_KEY`, `REGULATIONS_GOV_API_KEY`, `YOUTUBE_API_KEY`
- **Free Push Digests:** `DISCORD_WEBHOOK_URL`, `SLACK_WEBHOOK_URL`, or `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`

### LLM Models and Costs
- Defaults on OpenRouter: `anthropic/claude-haiku-5.5` reads and groups, `anthropic/claude-sonnet-5.6` writes, `anthropic/claude-opus-5.6` attacks. Change them with `LLM_EXTRACT_MODEL`, `LLM_SYNTH_MODEL` and `LLM_CRITIC_MODEL`
- Every run first checks that the models still exist. A retired one is replaced by a fallback and reported on the dashboard
- A first full run cost $1.01 on 31 December 2026 (664 items, 10 ideas). Later runs mostly pay for new items and changed problems
- `MAX_LLM_COST_PER_RUN_USD` (default `1.5`) stops a run at this cost; only OpenRouter reports costs. `MAX_LLM_CALLS_PER_RUN` (default `160`) works with every provider. What is left over waits for the next run
- `LLM_EMBED_MODEL` is only used when the LLM cannot group: on Cloudflare the free Workers AI model, elsewhere `openai/text-embedding-3-small`
- Transient failures (429, 5xx, timeouts) are retried with backoff; other 4xx errors fail at once

### Optional $0 Free-Tier / Pay-As-You-Go Power-Ups
- `SERPER_API_KEY` — 2,500 free Google queries, then ~$1/1,000. Finds complaints on Reddit, G2, Capterra and Trustpilot, searches for competitors, and checks quotes from pages that block the radar. The most useful extra key
- `APIFY_TOKEN` — reads the results of review actors that you schedule in the Apify console, for example for G2 or Trustpilot. The radar starts none itself. $5/mo free platform credit
- `TWITTERAPI_IO_KEY` — ~$0.15 per 1,000 tweets (33× cheaper than X official API)
- `EXA_API_KEY` — ~2,500 free Lite semantic searches/month

---

## Deploy to Cloudflare Workers + D1 + Workflows + Workers AI

Signal Radar runs natively on Cloudflare with **zero servers or persistent volumes to manage**:
- **Workers + Hono** (`src/worker.ts`) serves the Morning Tear-Sheet dashboard and REST API globally over HTTPS
- **Cloudflare D1** (`migrations/`) stores raw items, checked statements, themes, dossiers, product prices, stage results, watchlists, idea lens, and source overrides
- **Cloudflare Workers AI** (`env.AI`) computes embeddings for the fallback grouping inside the free daily allowance
- **Cloudflare Workflows** (`src/workflow.ts`) executes the multi-minute pipeline in durable, auto-retried steps (`collect` → `extract` → `triangulate` → `synthesize` + `critic`)
- **Cron Triggers** (`wrangler.jsonc`) runs **Mon / Wed / Fri at `08:00 UTC`** (`0 8 * * MON,WED,FRI`). At about $1 a run that is up to $13 a month for the models, plus $5 for Workers Paid. Use day names: Cloudflare counts Sunday as 1, unlike most cron tools

```bash
# 1. Authenticate Wrangler (once)
npx wrangler login

# 2. Create the D1 database (skip if already created) and paste database_id into wrangler.jsonc
npx wrangler d1 create signal-radar

# 3. New database only: apply the migrations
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

**Updating an existing deployment:** just deploy. The Worker adds new tables and columns itself on its first request. Do not run step 3 when `npx wrangler d1 migrations list signal-radar --remote` shows migrations as pending although their tables exist: 0002 would fail on columns that are already there. After the first successful run, old ideas whose evidence was never checked move to quarantine; you can restore them. Shortlisted and dismissed ideas stay as they are.

Some sites answer an ordinary server but not Cloudflare: in December 2026 this was true for the App Store, Stack Exchange, SEC and OpenAlex. Run the radar on a server or your own computer if you need them. The dashboard and `npm run doctor` show which sources return nothing, and why.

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
