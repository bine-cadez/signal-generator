import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { SqlDriver, SqlParam, SqlRunResult, SqlStatement } from "./driver.js";
import { SCHEMA_SQL } from "./schema.js";

const require = createRequire(import.meta.url);
const sqlite = require("node:sqlite") as typeof import("node:sqlite");

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new sqlite.DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA foreign_keys = ON;");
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
