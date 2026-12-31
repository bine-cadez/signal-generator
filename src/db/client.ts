import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { SqlDriver, SqlParam, SqlRunResult, SqlStatement } from "./driver.js";
import { ADDED_COLUMNS, SCHEMA_SQL } from "./schema.js";

const require = createRequire(import.meta.url);
const sqlite = require("node:sqlite") as typeof import("node:sqlite");

function getTableColumns(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  return new Set(rows.map((r) => String(r.name || "")));
}

function addColumnIfMissing(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = getTableColumns(db, table);
  if (cols.size > 0 && !cols.has(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

/**
 * Idempotently upgrade existing local v1 SQLite databases to the v2 quality-engine schema
 * (mirrors `migrations/0002_quality_engine.sql` used on Cloudflare D1).
 */
function upgradeExistingSchema(db: DatabaseSync): void {
  const rawCols = getTableColumns(db, "raw_items");
  if (rawCols.size === 0) return;

  addColumnIfMissing(db, "raw_items", "discarded", "INTEGER NOT NULL DEFAULT 0");
  addColumnIfMissing(db, "raw_items", "discard_reason", "TEXT");

  addColumnIfMissing(db, "signal_atoms", "job_to_be_done", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "signal_atoms", "broken_constraint", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "signal_atoms", "current_workaround", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "signal_atoms", "buyer_type", "TEXT NOT NULL DEFAULT 'b2b_smb'");
  addColumnIfMissing(db, "signal_atoms", "pain_frequency", "TEXT NOT NULL DEFAULT 'weekly'");
  addColumnIfMissing(db, "signal_atoms", "jurisdiction", "TEXT NOT NULL DEFAULT 'global'");

  addColumnIfMissing(db, "clusters", "coherence_score", "REAL NOT NULL DEFAULT 4.0");
  addColumnIfMissing(db, "clusters", "coherence_note", "TEXT");
  addColumnIfMissing(db, "clusters", "cluster_hash", "TEXT");

  for (const { table, column, type } of ADDED_COLUMNS) addColumnIfMissing(db, table, column, type);

  // Upgrade v1 opportunities table (which had ON DELETE CASCADE on cluster_id) to v2 longitudinal table
  const oppCols = getTableColumns(db, "opportunities");
  if (oppCols.size > 0 && !oppCols.has("opportunity_key")) {
    db.exec("PRAGMA foreign_keys = OFF;");
    db.exec("BEGIN;");
    try {
      db.exec(`
        CREATE TABLE opportunities_v2 (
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
      `);
      db.exec("COMMIT;");
    } catch (error) {
      db.exec("ROLLBACK;");
      throw error;
    } finally {
      db.exec("PRAGMA foreign_keys = ON;");
    }
  }
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new sqlite.DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  upgradeExistingSchema(db);
  db.exec(SCHEMA_SQL);
  return db;
}

/**
 * Wrap Node 22's built-in `DatabaseSync` in the shared async `SqlDriver` interface so the exact
 * same `SignalRepository` runs against local SQLite in dev/tests and Cloudflare D1 in production.
 */
export function createSqliteDriver(db: DatabaseSync): SqlDriver {
  return {
    async all<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
      return db.prepare(sql).all(...params) as T[];
    },

    async get<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
      return db.prepare(sql).get(...params) as T | undefined;
    },

    async run(sql: string, params: SqlParam[] = []): Promise<SqlRunResult> {
      const res = db.prepare(sql).run(...params);
      return { changes: Number(res.changes ?? 0) };
    },

    async batch(statements: SqlStatement[]): Promise<SqlRunResult[]> {
      if (statements.length === 0) return [];
      const results: SqlRunResult[] = [];
      db.exec("BEGIN");
      try {
        for (const s of statements) {
          const res = db.prepare(s.sql).run(...(s.params ?? []));
          results.push({ changes: Number(res.changes ?? 0) });
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return results;
    },
  };
}
