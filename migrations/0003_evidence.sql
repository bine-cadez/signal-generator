-- Graded evidence, paid products and research-stage results. Adds tables only.
-- The Worker also creates these by itself when they are missing (src/db/d1.ts).

CREATE TABLE IF NOT EXISTS atom_evidence (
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
);

CREATE INDEX IF NOT EXISTS idx_atom_evidence_anchor ON atom_evidence(anchor);

CREATE TABLE IF NOT EXISTS theme_checks (
  cluster_hash TEXT PRIMARY KEY,
  solvable INTEGER NOT NULL,
  stakes TEXT NOT NULL,
  reason TEXT NOT NULL,
  search TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS opportunity_evidence (
  opportunity_key TEXT PRIMARY KEY,
  raw_item_ids_json TEXT NOT NULL,
  assessment_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS market_products (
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
);

CREATE TABLE IF NOT EXISTS stage_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_key TEXT NOT NULL,
  stage TEXT NOT NULL,
  verdict TEXT NOT NULL,
  model TEXT,
  summary TEXT NOT NULL,
  details_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_stage_results_key ON stage_results(opportunity_key, id);
