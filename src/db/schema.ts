/**
 * Tables for graded evidence, paid products and research results. Same SQL as `migrations/0003_evidence.sql`.
 * They only add tables, so the Worker can create them on an existing D1 database by itself. A new column goes in here, in the
 * migration and in ADDED_COLUMNS.
 */
export const EVIDENCE_TABLES: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS atom_evidence (
    raw_item_id INTEGER PRIMARY KEY REFERENCES raw_items(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    money_level INTEGER NOT NULL,
    quote TEXT NOT NULL,
    proof TEXT,
    verified INTEGER NOT NULL,
    speaker TEXT NOT NULL,
    voice TEXT NOT NULL,
    origin TEXT NOT NULL,
    anchor TEXT,
    thread TEXT,
    votes INTEGER NOT NULL DEFAULT 0,
    request_note TEXT,
    settled TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_atom_evidence_anchor ON atom_evidence(anchor)`,
  `CREATE TABLE IF NOT EXISTS theme_checks (
    cluster_hash TEXT PRIMARY KEY,
    solvable INTEGER NOT NULL,
    stakes TEXT NOT NULL,
    reason TEXT NOT NULL,
    search TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS opportunity_evidence (
    opportunity_key TEXT PRIMARY KEY,
    raw_item_ids_json TEXT NOT NULL,
    assessment_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE TABLE IF NOT EXISTS market_products (
    anchor TEXT NOT NULL,
    observed_on TEXT NOT NULL,
    marketplace TEXT NOT NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    category TEXT,
    price_from REAL,
    price_100_users REAL,
    currency TEXT,
    period TEXT,
    pricing TEXT NOT NULL,
    rating REAL,
    review_count INTEGER NOT NULL,
    unhappy_count INTEGER NOT NULL,
    installs INTEGER,
    PRIMARY KEY (anchor, observed_on)
  )`,
  `CREATE TABLE IF NOT EXISTS stage_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    opportunity_key TEXT NOT NULL,
    stage TEXT NOT NULL,
    verdict TEXT NOT NULL,
    model TEXT,
    summary TEXT NOT NULL,
    details_json TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  `CREATE INDEX IF NOT EXISTS idx_stage_results_key ON stage_results(opportunity_key, id)`,
];

/** Columns that these tables got later. A database that was created before gets them when it is opened. */
export const ADDED_COLUMNS = [{ table: "market_products", column: "price_100_users", type: "REAL" }] as const;

/**
 * Shared SQLite / Cloudflare D1 schema (matches the files in `migrations/`).
 */
export const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS raw_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    pillar TEXT NOT NULL,
    default_vectors TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    url TEXT NOT NULL,
    author TEXT,
    published_at TEXT,
    engagement_score REAL NOT NULL DEFAULT 0,
    industry_hint TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    collected_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    processed INTEGER NOT NULL DEFAULT 0,
    discarded INTEGER NOT NULL DEFAULT 0,
    discard_reason TEXT,
    UNIQUE(source, external_id)
  );

  CREATE INDEX IF NOT EXISTS idx_raw_items_pillar ON raw_items(pillar);
  CREATE INDEX IF NOT EXISTS idx_raw_items_processed ON raw_items(processed);
  CREATE INDEX IF NOT EXISTS idx_raw_items_collected ON raw_items(collected_at DESC);
  CREATE INDEX IF NOT EXISTS idx_raw_items_discarded ON raw_items(source, discarded);

  CREATE TABLE IF NOT EXISTS signal_atoms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    raw_item_id INTEGER NOT NULL UNIQUE REFERENCES raw_items(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    pillar TEXT NOT NULL,
    signal_vector TEXT NOT NULL,
    summary TEXT NOT NULL,
    quote_evidence TEXT NOT NULL,
    persona_icp TEXT NOT NULL,
    industry TEXT NOT NULL,
    business_model_fit TEXT NOT NULL,
    incumbent_or_tool TEXT NOT NULL,
    keywords_json TEXT NOT NULL,
    urgency_score INTEGER NOT NULL DEFAULT 3,
    confidence REAL NOT NULL DEFAULT 0.6,
    source_url TEXT NOT NULL,
    published_at TEXT NOT NULL,
    extraction_mode TEXT NOT NULL DEFAULT 'heuristic',
    job_to_be_done TEXT NOT NULL DEFAULT '',
    broken_constraint TEXT NOT NULL DEFAULT '',
    current_workaround TEXT NOT NULL DEFAULT '',
    buyer_type TEXT NOT NULL DEFAULT 'b2b_smb',
    pain_frequency TEXT NOT NULL DEFAULT 'weekly',
    jurisdiction TEXT NOT NULL DEFAULT 'global',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_atoms_pillar ON signal_atoms(pillar);
  CREATE INDEX IF NOT EXISTS idx_atoms_vector ON signal_atoms(signal_vector);
  CREATE INDEX IF NOT EXISTS idx_atoms_industry ON signal_atoms(industry);

  CREATE TABLE IF NOT EXISTS atom_embeddings (
    atom_id INTEGER PRIMARY KEY REFERENCES signal_atoms(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    vector_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS clusters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    theme_summary TEXT NOT NULL,
    industries_json TEXT NOT NULL,
    pillars_json TEXT NOT NULL,
    vectors_json TEXT NOT NULL,
    pillar_count INTEGER NOT NULL,
    vector_count INTEGER NOT NULL,
    atom_count INTEGER NOT NULL,
    triangulation_score REAL NOT NULL,
    top_keywords_json TEXT NOT NULL,
    atom_ids_json TEXT NOT NULL,
    coherence_score REAL NOT NULL DEFAULT 4.0,
    coherence_note TEXT,
    cluster_hash TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_clusters_score ON clusters(triangulation_score DESC);

  CREATE TABLE IF NOT EXISTS opportunities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cluster_id INTEGER,
    opportunity_key TEXT NOT NULL,
    title TEXT NOT NULL,
    business_type TEXT NOT NULL,
    one_liner TEXT NOT NULL,
    problem_thesis TEXT NOT NULL,
    why_now_trigger TEXT NOT NULL,
    willingness_to_pay_proof TEXT NOT NULL,
    target_customer TEXT NOT NULL,
    proposed_wedge_mvp TEXT NOT NULL,
    monetization_model TEXT NOT NULL,
    distribution_channel TEXT NOT NULL,
    saturation_check TEXT NOT NULL,
    market_state TEXT NOT NULL DEFAULT 'open_wedge',
    named_competitors_json TEXT NOT NULL DEFAULT '[]',
    devils_advocate_risks_json TEXT NOT NULL,
    evidence_links_json TEXT NOT NULL,
    conviction_score INTEGER NOT NULL,
    scorecard_json TEXT,
    tarpit_check TEXT,
    alternative_wedges_json TEXT NOT NULL DEFAULT '[]',
    validation_plan_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    dismiss_reason TEXT,
    quarantine_reason TEXT,
    synthesis_mode TEXT NOT NULL DEFAULT 'dossier_pack',
    prompt_pack TEXT NOT NULL,
    cluster_hash TEXT,
    runs_seen INTEGER NOT NULL DEFAULT 1,
    previous_score INTEGER,
    first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_opportunities_key ON opportunities(opportunity_key);
  CREATE INDEX IF NOT EXISTS idx_opportunities_score ON opportunities(conviction_score DESC);
  CREATE INDEX IF NOT EXISTS idx_opportunities_status ON opportunities(status, conviction_score DESC);

  CREATE TABLE IF NOT EXISTS collector_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    collector_id TEXT NOT NULL,
    pillar TEXT NOT NULL,
    status TEXT NOT NULL,
    fetched INTEGER NOT NULL DEFAULT 0,
    inserted INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    message TEXT,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_runs_collector ON collector_runs(collector_id, started_at DESC);

  CREATE TABLE IF NOT EXISTS watch_targets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    target TEXT NOT NULL UNIQUE,
    last_hash TEXT,
    last_snapshot TEXT,
    last_checked_at TEXT,
    enabled INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS pipeline_jobs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    phase TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    summary TEXT,
    error TEXT,
    report_json TEXT,
    workflow_id TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_jobs_started ON pipeline_jobs(started_at DESC);

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  ${EVIDENCE_TABLES.join(";\n  ")};
`;
