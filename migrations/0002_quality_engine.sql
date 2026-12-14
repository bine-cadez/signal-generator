-- Signal Radar v2: Quality Engine, Semantic Embeddings, Longitudinal Memory & Idea Lens

ALTER TABLE raw_items ADD COLUMN discarded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE raw_items ADD COLUMN discard_reason TEXT;

ALTER TABLE signal_atoms ADD COLUMN job_to_be_done TEXT NOT NULL DEFAULT '';
ALTER TABLE signal_atoms ADD COLUMN broken_constraint TEXT NOT NULL DEFAULT '';
ALTER TABLE signal_atoms ADD COLUMN current_workaround TEXT NOT NULL DEFAULT '';
ALTER TABLE signal_atoms ADD COLUMN buyer_type TEXT NOT NULL DEFAULT 'b2b_smb';
ALTER TABLE signal_atoms ADD COLUMN pain_frequency TEXT NOT NULL DEFAULT 'weekly';
ALTER TABLE signal_atoms ADD COLUMN jurisdiction TEXT NOT NULL DEFAULT 'global';

ALTER TABLE clusters ADD COLUMN coherence_score REAL NOT NULL DEFAULT 4.0;
ALTER TABLE clusters ADD COLUMN coherence_note TEXT;
ALTER TABLE clusters ADD COLUMN cluster_hash TEXT;

CREATE TABLE IF NOT EXISTS atom_embeddings (
  atom_id INTEGER PRIMARY KEY REFERENCES signal_atoms(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  vector_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Recreate opportunities without ON DELETE CASCADE on cluster_id so re-clustering never wipes
-- longitudinal memory, shortlisted briefs, or user dismissal feedback.
CREATE TABLE IF NOT EXISTS opportunities_v2 (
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

INSERT INTO opportunities_v2 (
  id, cluster_id, opportunity_key, title, business_type, one_liner, problem_thesis,
  why_now_trigger, willingness_to_pay_proof, target_customer, proposed_wedge_mvp,
  monetization_model, distribution_channel, saturation_check, devils_advocate_risks_json,
  evidence_links_json, conviction_score, synthesis_mode, prompt_pack, first_seen_at, last_seen_at, created_at
)
SELECT
  id, cluster_id, 'legacy-' || id, title, business_type, one_liner, problem_thesis,
  why_now_trigger, willingness_to_pay_proof, target_customer, proposed_wedge_mvp,
  monetization_model, distribution_channel, saturation_check, devils_advocate_risks_json,
  evidence_links_json, conviction_score, synthesis_mode, prompt_pack, created_at, created_at, created_at
FROM opportunities;

DROP TABLE opportunities;
ALTER TABLE opportunities_v2 RENAME TO opportunities;

CREATE UNIQUE INDEX IF NOT EXISTS idx_opportunities_key ON opportunities(opportunity_key);
CREATE INDEX IF NOT EXISTS idx_opportunities_score ON opportunities(conviction_score DESC);
CREATE INDEX IF NOT EXISTS idx_opportunities_status ON opportunities(status, conviction_score DESC);
CREATE INDEX IF NOT EXISTS idx_raw_items_discarded ON raw_items(source, discarded);
