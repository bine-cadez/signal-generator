import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

const require = createRequire(import.meta.url);
const sqlite = require("node:sqlite") as typeof import("node:sqlite");

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new sqlite.DatabaseSync(dbPath);
  // Wait up to 5s on a locked DB (e.g. CLI + server touching the same file) instead of failing instantly
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA journal_mode = WAL;");
  // NORMAL is durable across app crashes in WAL mode and much faster than FULL
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  return db;
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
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
      UNIQUE(source, external_id)
    );

    CREATE INDEX IF NOT EXISTS idx_raw_items_pillar ON raw_items(pillar);
    CREATE INDEX IF NOT EXISTS idx_raw_items_processed ON raw_items(processed);
    CREATE INDEX IF NOT EXISTS idx_raw_items_collected ON raw_items(collected_at DESC);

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
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_atoms_pillar ON signal_atoms(pillar);
    CREATE INDEX IF NOT EXISTS idx_atoms_vector ON signal_atoms(signal_vector);
    CREATE INDEX IF NOT EXISTS idx_atoms_industry ON signal_atoms(industry);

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
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_clusters_score ON clusters(triangulation_score DESC);

    CREATE TABLE IF NOT EXISTS opportunities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cluster_id INTEGER NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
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
      devils_advocate_risks_json TEXT NOT NULL,
      evidence_links_json TEXT NOT NULL,
      conviction_score INTEGER NOT NULL,
      synthesis_mode TEXT NOT NULL DEFAULT 'dossier_pack',
      prompt_pack TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_opportunities_score ON opportunities(conviction_score DESC);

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
  `);
}
