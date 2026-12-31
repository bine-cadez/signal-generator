# Dynamic Context Atlas for AI Product Ideation

> **Core Thesis:** Asking an LLM *"give me a startup idea"* fails because models regress to the statistical mean of their training data (old concepts, saturated SaaS clichés, zero awareness of what broke *this week*). Great product ideas almost always sit at the **intersection of four real-time vectors**:
>
> $$\text{High-Conviction Idea} = \text{Active Pain} \times \text{Willingness-to-Pay Proof} \times \text{Timing / Trigger Event} \times \text{New Capability Enabler}$$
>
> If your automation only scrapes Reddit complaints, you get *wishlists* people won't pay for. If it cross-references **complaints** against **job postings, ad spend, new regulations, pricing hikes, and newly released AI/open-source capabilities**, the LLM stops guessing and starts *deducing* concrete wedges.

---

## Critical 2025–2026 API & Scraping Traps (Save Yourself Days)

Before building connectors, note major platform shifts that break older tutorials and scripts:

1. **Reddit killed public RSS feeds and locked down unauthenticated `.json`:** Appending `.rss` is dead; appending `.json` hits aggressive Cloudflare `403` blocks. Pullpush suffers frequent outages.
   - **What works now:** **Arctic Shift** (free historical archive + Hugging Face Parquet dumps, lags a few hours) for backfills; **managed read APIs** (`FetchLayer`, `Bridgly`, `ScrapeBadger`, `SociaVault`) or **Apify / Bright Data** actors for live streams; official OAuth API only if approved for your use case.
   - **Update, 31 December 2026:** the Arctic Shift API answers with errors, and Reddit [ends public API access in March 2027](https://ppc.land/reddit-to-halt-public-data-api-access-in-march-2027-as-14-000-apps-register/). The route that remains is Google's index, for example through Serper.
2. **X (Twitter) official API is prohibitively expensive for reads:** Strict pay-per-use (~$0.005/post = **$5.00 per 1,000 tweets**).
   - **What works now:** Third-party read APIs like **`twitterapi.io`** (~$0.15 / 1k tweets), **`SocialData`** (~$0.20 / 1k results), **`ScrapeBadger`**, or **Apify** (~$0.15–$0.40 / 1k tweets).
3. **Upwork permanently removed RSS feeds (August 20, 2024):** All old `.../rss` search endpoints return `404`, and raw scrapers hit instant Cloudflare `403`s.
   - **What works now:** Approved Official Upwork GraphQL API, or specialized monitoring tools with webhook/Slack/Telegram alerts (**Vollna**, **GigRadar**, **UpHunt**, **Wavio**).
4. **`pytrends` was officially archived (early 2025):** Unofficial Google Trends Python scripts break constantly.
   - **What works now:** Apply for Google's **Official Google Trends API (Alpha, launched July 2025)** with consistently scaled 5-year windows, OR use **DataForSEO** (pay-as-you-go), **SerpApi**, or **Glimpse API** (which adds *absolute search volume* estimates).
5. **Meta & LinkedIn Ad Libraries gate commercial data by jurisdiction — use the EU DSA loophole:**
   - Meta's official `ads_archive` Graph API restricts non-EU commercial ads, and LinkedIn exposes targeting criteria (job titles, company sizes, industries) + impression ranges **only for EU/Brazil ads** (due to the EU Digital Services Act). Querying EU-targeted ads gives you rich global SaaS/e-commerce ad intelligence legally and cleanly.
6. **USPTO legacy PatentsView APIs are migrating:** Move to the **USPTO Open Data Portal (`data.uspto.gov`)** and **Google Patents Public Datasets on BigQuery** (166M+ global publications, free tier 1 TiB SQL/month).

---

## The 12 Pillars of Dynamic Context

### Pillar 1: Direct Pain, Complaints & Unmet Demand ("People Bleeding Out Loud")

*What this captures:* Exact language of frustration, broken workflows, pricing rage, and DIY hacks.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **Hacker News** | Free REST API (Algolia + Firebase) | `https://hn.algolia.com/api/v1/search_by_date?query=...` | Free, **no key** | "Ask HN", "Show HN" teardowns, B2B/dev tool frustration, incumbent switching threads |
| **Bluesky** | Free real-time JSON WebSocket | **Jetstream** (`com.atproto.sync.subscribeRepos` JSON stream) | Free, **no key** | Live firehose of tech, media, science, and consumer chatter without X's paywall |
| **Reddit (Historical)** | Free Archive API / Parquet | **Arctic Shift** API & Hugging Face mirrors | Free, no key | Massive niche-subreddit pain mining (e.g., r/accounting, r/sysadmin, r/shopify, r/truckers) |
| **Reddit (Live)** | Managed API / Cloud Scraper | **Apify**, **FetchLayer**, **Bridgly**, **ScrapeBadger** | Paid (~$5–$30/mo) | Real-time thread + nested comment trees without Cloudflare blocks |
| **X / Twitter** | Third-party Read APIs | **`twitterapi.io`** (~$0.15/1k), **SocialData** (~$0.20/1k), **Apify** | Pay-as-you-go | Real-time complaints ("is there a tool that...", "@Competitor broken again", founder rants) |
| **Stack Exchange** | Official REST API v2.3 | `https://api.stackexchange.com/2.3/questions` | Free (key raises quota) | Recurring technical dead-ends across 180+ communities (Stack Overflow, ServerFault, SuperUser, GIS, Law, Quant, Personal Finance) |
| **Discourse Forums** | Native JSON endpoints | Append `.json` to **any** Discourse forum (`/latest.json`, `/top.json`, `/search.json`) | Free, **no key** | Thousands of SaaS/open-source/vertical user communities (n8n, Cursor, Obsidian, Home Assistant, Stripe, Shopify, Unreal, etc.) |
| **YouTube Comments & Transcripts** | Official Data API v3 / Scrapers | `commentThreads.list` (10k units/day free) or **Apify / EnsembleData / FetchLayer** | Free / Paid | Questions under tutorials ("how do I automate this for 500 files?"), product review criticism, competitor teardown comments |
| **TikTok Comments & Trends** | Cloud Scrapers / Data APIs | **Apify** (*Clockworks* / *Api Dojo*), **EnsembleData**, **TikTok Creative Center** (web) | Paid | Consumer product wishes ("why doesn't X exist?", "take my money"), viral pain points, emerging micro-aesthetics |
| **Telegram Public Channels** | MTProto Client (`Telethon`) | Python **`Telethon`** library | Free (Telegram account) | Crypto/fintech, e-commerce, indie hacker, regional/non-English niche communities, deal-flow alerts |
| **Public Feature Boards (Canny, UserVoice, Productboard)** | Official API / Playwright / `changedetection.io` | Canny API (`/posts/list`) or Google dork `site:*.canny.io` + **Firecrawl / Crawl4AI** | Free / Paid | Literally upvoted, unfulfilled feature requests that incumbents are ignoring for 1–3+ years |

**High-Signal Pain Query Templates (Feed to Algolia HN / Exa / X / Reddit / Discourse):**
- `"is there a tool" OR "does anyone know a tool" OR "wish there was an app"`
- `"switched away from" OR "leaving [Incumbent]" OR "alternative to [Incumbent]"`
- `"paying way too much for" OR "just raised prices" OR "new pricing is insane"`
- `"doing this manually in excel" OR "spreadsheet nightmare" OR "copy pasting between"`
- `"hate how [Tool] doesn't" OR "why is there still no"`

---

### Pillar 2: Software, Marketplace & Local Review Mining ("Validated Categories With Broken Incumbents")

*What this captures:* Markets where buyers **already pay**, but incumbents have 1–3 star blind spots (bad UX, bloated enterprise pricing, missing integrations, horrible support).

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **G2, Capterra, Trustpilot** | Cloud Scrapers (handles DataDome) | **Apify** (*G2 Reviews*, *Capterra*, *All-in-One Review Scraper*), **Bright Data** | Pay-per-result | B2B SaaS 2-star & 3-star reviews ("Cons" field + company size + reviewer role = exact ICP & wedge) |
| **Shopify App Store** | Scraper / Apify Actor | **Apify** (*Shopify App Store Scraper*), store `products.json` | Pay-per-result / Free | E-commerce merchant pain inside a built-in distribution channel with transparent pricing & install badges |
| **Chrome Web Store** | Scraper / Apify Actor | **Apify** (*Chrome Web Store Reviews Scraper*) | Pay-per-result | High-user extensions (`100k+ users`) that were abandoned, broke on Manifest V3, or turned spammy |
| **WordPress.org Plugin Directory** | Official Free JSON API | `https://api.wordpress.org/plugins/info/1.2/?action=query_plugins` | Free, **no key** | Millions of SMB sites; filter for `100k+ active installs` + `last_updated > 1 year ago` + support forum complaints |
| **Atlassian Marketplace (Jira/Confluence)** | REST API / Apify | Atlassian Marketplace REST API v2 / **Apify** actor | Free / Paid | High-ACV enterprise workflow gaps (Jira, Confluence, Bitbucket) |
| **Apple App Store & Google Play** | Scrapers / App Intel APIs | `app-store-scraper`, `google-play-scraper` (OSS), **Outscraper**, **Appfigures**, **Apify** | Free OSS / Paid | Consumer mobile apps with high downloads + declining recent ratings (especially post-update backlash) |
| **Amazon Reviews & Q&A** | **Keepa API** / Apify / Rainforest API | `https://api.keepa.com` / **Apify** Amazon scrapers | Paid | Physical product defects ("breaks after 2 weeks", "wish it came in size X"), Q&A showing pre-purchase anxieties |
| **Google Maps & Local SMB Reviews** | **Outscraper API** / Google Places API | `https://api.app.outscraper.com` | Pay-as-you-go / Free tier | Offline service verticals (HVAC, dentists, auto shops, logistics, salons) with terrible scheduling, billing, or communication complaints |
| **Steam Reviews & Store** | Official Steam Web API + Store API | `https://store.steampowered.com/appreviews/{appid}?json=1` | Free, **no key** | Gaming, modding, creator-tool, and niche simulation demand |

---

### Pillar 3: Developer Friction, Open-Source Momentum & "Spreadsheet Band-Aids"

*What this captures:* Where technical builders are hitting walls, maintaining ugly glue code, or adopting brand-new primitives.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **GitHub Search API (Issues/Repos)** | Official REST / GraphQL API | `https://api.github.com/search/issues?q=is:open+sort:reactions-+1` | Free (PAT raises limits) | Open issues with `100+ 👍` reactions = massive unbuilt features; high-star repos with no commits in 18 months = fork/hosted-SaaS opportunity |
| **GH Archive (BigQuery)** | SQL over Public Dataset | BigQuery dataset `githubarchive.day.*` | Free (1 TiB/mo sandbox) | Hourly firehose of every public GitHub event globally — detect sudden velocity spikes in new repos/ecosystems *weeks* before HN covers them |
| **npm & PyPI Download Telemetry** | Free API / BigQuery | `https://api.npmjs.org/downloads/point/last-month/{pkg}` & BigQuery `bigquery-public-data.pypi.file_downloads` | Free | Real adoption velocity of frameworks, SDKs, MCP servers, agent libraries (distinguishes real usage from Twitter hype) |
| **Hugging Face Hub API** | Official REST API | `https://huggingface.co/api/models?sort=trendingScore` (+ `/datasets`, `/spaces`) | Free, **no key** | New open-weights models/modalities (voice, OCR, video, 3D, medical, code) that just made a previously expensive workflow 100x cheaper |
| **Automation Template Libraries (n8n, Zapier, Make, Airtable)** | Crawl / Public JSON | Scrape n8n templates (`n8n.io/workflows`), Zapier integrations directory via **Crawl4AI / Firecrawl** | Free | If thousands of people glue 6 apps together with fragile webhooks, that entire glue workflow is a standalone vertical SaaS |
| **Product Hunt** | Official GraphQL API v2 | `https://api.producthunt.com/v2/api/graphql` | Free (Bearer token) | Launch saturation (what to *avoid* because 50 clones launched this month) + comment threads revealing what early adopters actually wanted |

---

### Pillar 4: Commercial Intent, Ad Spend & Search Demand ("Follow the Money")

*What this captures:* Proof that customers actively search for solutions and businesses profitably acquire them with paid ads.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **Meta Ad Library** | Official Graph API (`ads_archive`) + Scrapers | `graph.facebook.com/.../ads_archive` (EU/political); **Apify / SearchAPI** (global commercial) | Free (ID verified) / Paid | **Longevity signal:** Any ad running `60+ days` is almost certainly profitable -> reverse-engineer the offer, angle, and landing page |
| **LinkedIn Ad Library** | Scraping APIs (no public API) | **Apify**, **FetchLayer**, **Piloterr**, **RichAPI** (filter EU/Brazil for targeting metadata!) | Paid | B2B SaaS ad copy, pain-point hooks, AND exact job titles / company sizes / industries competitors pay $15/click to reach |
| **Google Ads Transparency Center** | Scraping APIs (no official API) | **SearchAPI**, **RichAPI**, **Apify** | Paid | High-intent search ad creatives & landing pages of incumbents |
| **Google Trends & Rising Searches** | Official Trends API (Alpha) / Third-party APIs | **Google Trends API (Alpha)**, **DataForSEO**, **SerpApi**, **Glimpse API** | Gated Alpha / Pay-as-you-go | Breakout search terms (`+500%` YoY), seasonal waves, and (via Glimpse) calibrated *absolute* monthly search volume |
| **Google Autocomplete & People Also Ask (PAA)** | SERP APIs | **DataForSEO**, **Serper.dev** (~$1/1k queries), **SerpApi** | Very cheap | Long-tail commercial queries (`"how to automate [X]"`, `"best software for [niche]"`, `"[tool] alternative"`) |
| **Wikipedia Pageviews API** | Official Wikimedia REST API | `https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/{Y}/{M}/{D}` | Free, **no key** | Unfiltered real-time spikes in global attention across millions of specific topics, diseases, regulations, technologies, and companies |
| **Exploding Topics / Pinterest Trends** | Web / Paid API | Exploding Topics Pro / Pinterest Trends | Paid / Free web | Early consumer & e-commerce trend trajectories before mainstream peak |

---

### Pillar 5: Hiring, Talent & Freelance Demand ("Human Labor Waiting to Be Productized")

*What this captures:* Companies literally writing public specs of recurring work they're willing to pay $500–$150,000/yr for.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **Greenhouse Job Boards** | **Public Unauthenticated JSON API** | `https://boards-api.greenhouse.io/v1/boards/{company_slug}/jobs?content=true` | Free, **no key** | Internal tooling pain, new AI/ops roles, compliance hires, and tech-stack transitions across thousands of startups/enterprises |
| **Lever Job Boards** | **Public Unauthenticated JSON API** | `https://api.lever.co/v0/postings/{company_slug}?mode=json` (`api.eu.lever.co` for EU) | Free, **no key** | Same as above — fast, clean JSON, zero anti-bot friction |
| **Ashby Job Boards** | **Public Unauthenticated JSON API** | `https://api.ashbyhq.com/posting-api/job-board/{company_slug}?includeCompensation=true` | Free, **no key** | Fastest-growing tech startup ATS — includes **compensation bands** showing how much budget a role/problem commands |
| **HN "Who is Hiring"** | Algolia HN API | Filter monthly `Who is hiring?` threads | Free, **no key** | Bleeding-edge tech stack adoption and seed/Series A startup priorities |
| **Adzuna / USAJOBS APIs** | Official REST APIs | `api.adzuna.com` / `data.usajobs.gov/api/search` | Free (API key) | Broad non-tech SMB & government hiring volume, salary shifts, labor shortages (labor shortage = automation willingness-to-pay!) |
| **Upwork / Freelancer.com** | Official API / **Vollna / GigRadar / UpHunt** | Freelancer.com REST API; Upwork via **Vollna / GigRadar** (RSS dead since Aug 2024) | Paid / Approval | **Goldmine:** Repeated freelance jobs (*"scrape X daily"*, *"reconcile QuickBooks + Shopify"*, *"format PDFs into CAD"*) are ready-made vertical software specs |

---

### Pillar 6: Regulatory, Legal & Compliance Catalysts ("Forced Overnight Markets")

*What this captures:* New laws and enforcement actions that **legally force** thousands of companies to buy compliance/workflow software by a hard deadline.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **Federal Register API (US)** | Official Free REST JSON API | `https://www.federalregister.gov/api/v1/documents.json` | Free, **no key** | Daily new proposed/final federal rules, executive orders, agency mandates (EPA, SEC, CMS/HHS, FAA, FTC, FinCEN) |
| **Regulations.gov API (US)** | Official Free REST JSON API | `https://api.data.gov/regulations/v4/dockets` & `/comments` | Free (`api.data.gov` key) | **Hidden gem:** Public comment dockets where industry associations & SMBs write 10-page letters explaining *exactly* why a new rule will be an operational nightmare to comply with |
| **Congress.gov & LegiScan APIs** | Official REST APIs | `api.congress.gov` / `legiscan.com/legiscan` | Free tier | Pending federal & 50-state bills (e.g., state AI disclosure laws, data privacy, building energy mandates, payroll transparency) |
| **EUR-Lex / EU Open Data Portal** | SPARQL / REST / RSS | `data.europa.eu` / EUR-Lex Cellar API | Free | EU-wide mandatory regimes (EU AI Act, CSRD, Digital Product Passports, e-invoicing mandates) that ripple globally |
| **CourtListener / RECAP API** | Official REST API (Free Law Project) | `https://www.courtlistener.com/api/rest/v4/` | Free (token) | Waves of class-action lawsuits (ADA website accessibility, TCPA, BIPA, copyright, AI liability) -> immediate compliance-tool demand |

---

### Pillar 7: Government Procurement, RFPs & Grants ("Problems With Budgets Already Attached")

*What this captures:* Public agencies literally publishing exact technical problem statements and dollar budgets.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **SAM.gov Opportunities API (US)** | Official REST JSON API | `https://api.sam.gov/prod/opportunities/v2/search?api_key=...` | Free (account key; 10–1,000 req/day) | Live federal RFPs, RFIs, Sources Sought notices — see what agencies *can't* buy off-the-shelf yet |
| **USASpending.gov API** | Official Free REST API | `https://api.usaspending.gov/api/v2/` | Free, **no key** | Historical contract awards — see which bloated legacy contractors get paid $10M+ for software you could modernize |
| **SBIR / STTR & Grants.gov** | Official APIs / JSON feeds | `sbir.gov/api` / `grants.gov` | Free | Deep-tech / dual-use R&D topics governments actively fund non-dilutively |
| **TED Europa / UK Contracts Finder** | Official Open APIs | `ted.europa.eu` API / `contractsfinder.service.gov.uk` | Free | European & UK public-sector procurement RFPs |

---

### Pillar 8: Corporate Filings, Earnings Calls & Private Funding ("Where CEOs & VCs Are Bleeding or Investing")

*What this captures:* Legally audited disclosures of operational risks, margin pressure, and stealth startup funding.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **SEC EDGAR Official API** | Official Free JSON API | `https://data.sec.gov/submissions/CIK{10-digit}.json` & XBRL API | Free (compliant `User-Agent` header) | Real-time 10-K, 10-Q, 8-K, S-1 filings for every US public company |
| **SEC EDGAR EFTS + Form D** | Full-Text Search JSON / **SEC-API.io** | `https://efts.sec.gov/LATEST/search-index` (filter `formTypes: ["D"]`) or **SEC-API.io / Apify** | Free / Paid wrapper | **Early-stage radar:** Every US startup raising private capital files a Form D — catches stealth funding clusters *months* before TechCrunch |
| **10-K Risk Factor Diffs & Filings Search** | **Finnhub API** | Finnhub Filings Search + **10-K/10-Q Similarity Index** | Freemium / Paid | Automatically flags when a public company *suddenly rewrites* Item 1A Risk Factors (new supply-chain, cyber, AI, or regulatory pain!) |
| **Earnings Call Transcripts** | **Financial Modeling Prep (FMP)** / **Finnhub** | `https://financialmodelingprep.com/stable/earning-call-transcript` | Paid (affordable tiers) | Exact quotes from CEOs/CFOs on where headcount is bloated, where margins are squeezed, and what IT/AI initiatives have board-level budget |
| **YC Directory & Startup Directories** | Direct **Algolia JSON API** | Query YC's public Algolia index directly (clean JSON) | Free | Batch-by-batch tracking of what top accelerators are funding (and what *isn't* overcrowded yet) |
| **Micro-SaaS M&A & Revenue Feeds** | **Acquire.com**, **Flippa**, **TrustMRR** | Web / **Apify** / Telegram deal-alert channels | Free / Paid | Real Stripe-verified MRR, churn rates, profit margins, and exit multiples — shows which boring niches print cash quietly |

---

### Pillar 9: Consumer Protection, Safety & Civic Complaint Databases ("Massive Structured Pain Archives")

*What this captures:* Millions of structured, categorized, real-world failure reports filed directly with government agencies.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **CFPB Consumer Complaint Database** | Official Free JSON API | `https://www.consumerfinance.gov/data-research/consumer-complaints/search/api/v1/` | Free, **no key** | Millions of detailed narratives on banking, fintech, credit repair, debt collection, insurance, crypto & mortgage friction |
| **openFDA API** | Official Free JSON API | `https://api.fda.gov/` (drug/device adverse events, recalls, enforcement) | Free (optional key) | Healthcare, med-device, supplement, and food-safety compliance & recall-tracking gaps |
| **NHTSA Complaints & Recalls API** | Official Free JSON API | `https://api.nhtsa.gov/` | Free, **no key** | Automotive, EV, fleet-management, and aftermarket part reliability problems |
| **Municipal Open Data (Socrata / CKAN 311, Permits, Licenses)** | Free Socrata SODA API | `https://{city-portal}/resource/{dataset-id}.json` (NYC, SF, Chicago, Austin, Seattle, etc.) | Free (optional App Token) | Hyper-local real-world bottlenecks: 311 civic complaints, building permit backlogs (permit-expediting SaaS!), restaurant health violations, business licenses |

---

### Pillar 10: Macro, Demographics, Supply Chain & E-Commerce Flows ("Where the Market Is Growing Beneath the Surface")

*What this captures:* Structural tailwinds — industries adding thousands of new businesses, labor shifts, and physical supply-chain bottlenecks.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **US Census Business Formation Statistics (BFS)** | Official Free Census API | `https://api.census.gov/data/` (BFS weekly industry & county data) | Free (free key) | **Massive alpha:** Tracks weekly IRS EIN applications by NAICS industry & county — shows *exactly* which industries are seeing an explosion of brand-new businesses needing day-1 software |
| **FRED & BLS APIs** | Official Free REST APIs | `api.stlouisfed.org/fred` & `api.bls.gov/publicAPI/v2/` | Free (key) | Wage inflation by occupation, sector employment surges/drops, producer price indexes, interest-rate-sensitive sectors |
| **BuiltWith / Wappalyzer / HTTP Archive** | Paid APIs / Free BigQuery | **HTTP Archive** on BigQuery (`httparchive.*`); **BuiltWith / Wappalyzer** APIs | Free (BigQuery) / Paid | Macro web-tech migrations (e.g., millions of SMBs still stuck on legacy platforms, rising CMS/payment/analytics adoption) |
| **US Customs / ImportYeti** | Paid API / Scrapers | **ImportYeti** (CBP Bills of Lading), **USITC DataWeb** | Free web / Paid API | Physical product import surges, competitor factories, reshoring/tariff shifts creating supply-chain tooling opportunities |
| **Keepa API (Amazon)** | Paid Token API | `https://api.keepa.com` | Paid (~€19–€49+/mo) | Historical price, sales rank, stockout frequency, and review-velocity gaps across millions of SKUs |
| **OpenCorporates API** | REST API v0.4 | `https://api.opencorporates.com/v0.4/` | Freemium / Paid | Global company formations, subsidiaries, officers, and dissolution trends across jurisdictions |

---

### Pillar 11: Scientific Frontier, Patents & "New Capability Enablers" ("Why Now?")

*What this captures:* Half of great startup ideas aren't new problems — they are **old, well-known problems that just became solvable** because a paper, model, hardware drop, or expiring patent changed the cost curve by 10x.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **OpenAlex API** | Official Free REST API | `https://api.openalex.org/works` | Free, **no key** (email for polite pool) | 250M+ scholarly papers, citation velocity, institutional funding clusters — tracks emerging technical breakthroughs across bio, materials, robotics, AI |
| **arXiv API** | Official Free Atom/XML API | `http://export.arxiv.org/api/query` | Free, **no key** | Daily CS/AI/robotics/physics preprints (combine with Hugging Face Daily Papers to filter noise) |
| **Google Patents Public Datasets** | SQL via BigQuery | `patents-public-data.patents.publications` | Free (1 TiB/mo) | 166M+ global patent filings: track what Big Tech is patenting 2–5 years ahead, OR find **expiring patents** unlocking generic/open alternatives |
| **USPTO Open Data Portal (ODP)** | Official Free REST API | `https://data.uspto.gov` | Free (key) | Current US patent applications, office actions, and assignments (replacing legacy PatentsView endpoints) |
| **NIH RePORTER & NSF Awards APIs** | Official Free JSON APIs | `api.reporter.nih.gov/v2/projects/search` & `api.nsf.gov/services/v1/awards.json` | Free, **no key** | Billions in non-dilutive research grants showing which biotech, climate, and deep-tech verticals are about to commercialize |

---

### Pillar 12: Real-Time World Events, Prediction Markets & Competitor Trigger Monitors ("Catching Inflection Points on Day 1")

*What this captures:* Sudden exogenous shocks — vendor pricing hikes, acquisitions, outages, geopolitical shifts, and real-money forecasts.

| Source | Access Method | Endpoint / Tool | Cost / Auth | Signal Extracted |
| :--- | :--- | :--- | :--- | :--- |
| **Polymarket (Gamma / CLOB / Data APIs)** | Official Free REST APIs | `gamma-api.polymarket.com`, `clob.polymarket.com`, `data-api.polymarket.com/v2/` | Free, **no key** for reads | Real-money probabilities on tariffs, regulations, AI milestones, elections, M&A, and macro shocks — tells your AI *what's likely to happen next quarter* |
| **Kalshi Trade API v2** | Official Free REST API | `https://external-api.kalshi.com/trade-api/v2` | Free, **no key** for public market data (~20 req/s) | Regulated US prediction markets on Fed rates, CPI, climate, tech & policy outcomes |
| **Metaculus API** | Official REST API | `https://www.metaculus.com/api2/` | Free (account token required) | Longer-horizon scientific, AI, and biosecurity forecasts |
| **GDELT Project (BigQuery & DOC 2.0)** | Free BigQuery / REST API | BigQuery `gdelt-bq.gdeltv2.*` & DOC 2.0 API | Free (1 TiB/mo) | Global news, protests, strikes, supply-chain disruptions, and policy shifts across 100+ languages updated every 15 minutes |
| **Pricing Page, Changelog & ToS Monitors** | Self-hosted / Cloud | **`changedetection.io`** (open-source), **Firecrawl Change Tracking**, **RSSHub** | Free (self-hosted) / Paid | **Highest-ROI B2B trigger:** Detect the exact hour a major SaaS incumbent raises prices, kills a free tier, deprecates an API, or gets acquired by Private Equity -> instant "migration/alternative" opportunity |
| **Kickstarter / Indiegogo** | Cloud Scrapers | **Apify** (*Kickstarter Scraper*) | Pay-per-result | **Pre-order validation:** Products consumers already pre-paid $100k–$2M for, PLUS delayed/failed campaigns with angry backers still wanting the product |

---

## The Collection & Scraping Infrastructure Stack (2026)

Instead of writing fragile brittle scrapers from scratch, pair the APIs above with a modern **cascade collection stack**:

| Layer | Best Tool(s) | Why Use It | Approx. Cost |
| :--- | :--- | :--- | :--- |
| **Semantic / Exploratory Web Discovery** | **Exa.ai** | Neural embedding search — finds pages by *meaning* (e.g., *"blog posts complaining about ERP migrations in manufacturing"*) that keyword search misses | Free (~2,500 Lite/mo); ~$7/1k |
| **Fast Google SERP / Autocomplete / News** | **Serper.dev** or **Brave Search API** | Cheapest raw search index JSON for Google dorks (`site:*.canny.io`, `site:reddit.com`, `"alternative to"`) | ~$1/1k (Serper); ~$5/1k (Brave) |
| **Agent-Ready RAG Search** | **Tavily** | Returns pre-cleaned, cited snippets built to enrich an idea with quick competitive/market checks | 1,000 free/mo; ~$30/mo |
| **URL-to-Markdown (Single Pages)** | **Jina Reader** (`r.jina.ai/{url}`) | Zero-setup prefix that turns JS-heavy pages into clean LLM-ready Markdown | Free tier (rate-limited) |
| **Full Site Crawling & Structured JSON Extraction** | **Firecrawl** (managed) or **Crawl4AI** (100% open-source Python) | Turns pricing pages, docs, directories, and forums into clean Markdown or Pydantic/JSON schemas | Crawl4AI: **Free**; Firecrawl: 1k free, ~$16+/mo |
| **Hard Anti-Bot Marketplaces (G2, TikTok, Shopify, LinkedIn Ads, Maps)** | **Apify** / **Bright Data** / **Outscraper** | Managed residential proxies, Cloudflare/DataDome bypass, scheduled actors, webhook delivery | Pay-per-result (~$10–$50/mo) |
| **Universal Feed Unifier** | **RSSHub** (self-hosted) + **`changedetection.io`** | Converts thousands of non-RSS sites (GitHub releases, Discourse, changelogs, pricing pages) into uniform RSS/webhook streams | **Free** (Docker self-host) |
| **Massive SQL Public Warehouses** | **Google BigQuery Sandbox** | Query **GH Archive**, **Google Patents**, **GDELT**, **HTTP Archive**, and **PyPI downloads** with SQL — zero scraping required | **Free** (1 TiB scanned/mo) |

---

## Architecture: How to Turn This Context Into *Non-Obvious* AI Product Ideas

Dumping 10,000 scraped posts into an LLM prompt will **still** produce mediocre ideas. Build a **5-stage Signal Triangulation Pipeline**:

```
[1. Multi-Source Ingestors]  (Daily/Weekly cron + Streams -> Normalized JSON)
            │
            ▼
[2. Atomic Signal Extractor] (Cheap fast LLM extracts structured atoms, NOT ideas!)
   Each raw document -> {
     signal_type: "pain" | "workaround" | "trigger_event" | "wtp_proof" | "new_enabler",
     persona_icp: "...",
     industry_naics: "...",
     incumbent_or_tool: "...",
     quote_evidence: "...",
     urgency_score: 1-5,
     source_url: "...",
     timestamp: "..."
   }
            │
            ▼
[3. Embedding & Cross-Pillar Clustering] (pgvector / Qdrant)
   Cluster by semantic problem space + entity graph.
   ONLY promote clusters that hit >= 3 DISTINCT PILLARS, e.g.:
     ✓ Pain Cluster (Reddit/G2/Discourse complaints)
     ✓ Money Proof (Active LinkedIn/Meta ads >60d OR Greenhouse/Upwork spend)
     ✓ Timing Trigger (New Federal Register rule OR Incumbent price hike OR New HF model)
            │
            ▼
[4. Adversarial "Why Now / Why Not" Synthesizer] (Frontier Reasoning LLM)
   Given ONLY high-triangulation clusters:
     - Generate 3 concrete product wedges (not vague "AI platform" pitches)
     - Run automated Saturation Check via Exa/Serper + Product Hunt + YC directory
     - Force a "Devil's Advocate" pass (distribution channel, CAC vs ACV, moat, incumbent copy risk)
            │
            ▼
[5. Ranked Opportunity Dossier]
   Outputs: Problem Thesis, Verbatim Evidence Links, Trigger Event, WTP Proof,
   Existing Competitor Weaknesses, Exact Wedge MVP, and First 50 Customers to Outreach.
```

### Three Starter Blueprints (Depending on Your Budget & Focus)

1. **The $0/mo "Zero-Scraping" High-Alpha Starter (Pure Free APIs + BigQuery):**
   - **Pain:** Hacker News Algolia + Bluesky Jetstream + Stack Exchange API + Discourse `.json` + CFPB API + WordPress Plugin API
   - **Money:** Greenhouse / Lever / Ashby unauthenticated job APIs + SAM.gov RFPs + Census BFS weekly business formations
   - **Timing/Enablers:** Federal Register API + SEC EDGAR Form D + Polymarket/Kalshi APIs + Hugging Face Hub + OpenAlex + BigQuery (GH Archive + Google Patents + GDELT)
   - **Web extraction:** Self-hosted **Crawl4AI** + **changedetection.io** + **RSSHub**

2. **The ~$30–$50/mo "B2B SaaS Wedge Hunter":**
   - Everything above **PLUS** **Apify** (G2/Capterra 2–3★ reviews, Shopify App Store, LinkedIn EU Ad Library) + **Serper.dev** ($5 covers 5,000 searches) + **Exa.ai** + **`twitterapi.io`** (pay-as-you-go).

3. **The "Local / Physical / E-Commerce Arbitrage" Engine:**
   - **Outscraper** (Google Maps low-rated high-volume local verticals) + **Keepa API** (Amazon stockouts/price-gaps/complaints) + **Apify** (TikTok comments + Kickstarter + Meta Ad Library) + **Municipal Socrata 311/Permits APIs** + **Census BFS** county-level growth.
