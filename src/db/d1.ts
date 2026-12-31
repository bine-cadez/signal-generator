import type { SqlDriver, SqlParam, SqlRunResult, SqlStatement } from "./driver.js";
import { ADDED_COLUMNS, EVIDENCE_TABLES } from "./schema.js";

/**
 * Minimal structural subset of Cloudflare's `D1Database` binding so this module compiles cleanly
 * both inside Cloudflare Workers and in plain Node/Vitest without global type clashes.
 */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = unknown>(
    statements: D1PreparedStatementLike[],
  ): Promise<Array<{ meta?: { changes?: number }; results?: T[] }>>;
}

const D1_BATCH_CHUNK = 50;

/**
 * Wrap a Cloudflare D1 binding (`env.DB`) in the async `SqlDriver` interface.
 * Large write batches are chunked to stay well under D1's per-batch payload and query limits.
 */
export function createD1Driver(db: D1DatabaseLike): SqlDriver {
  const bind = (sql: string, params: SqlParam[] = []) => {
    const stmt = db.prepare(sql);
    return params.length > 0 ? stmt.bind(...params) : stmt;
  };

  return {
    async all<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
      const res = await bind(sql, params).all<T>();
      return (res.results ?? []) as T[];
    },

    async get<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
      const row = await bind(sql, params).first<T>();
      return row ?? undefined;
    },

    async run(sql: string, params: SqlParam[] = []): Promise<SqlRunResult> {
      const res = await bind(sql, params).run();
      return { changes: Number(res.meta?.changes ?? 0) };
    },

    async batch(statements: SqlStatement[]): Promise<SqlRunResult[]> {
      if (statements.length === 0) return [];
      const results: SqlRunResult[] = [];
      for (let i = 0; i < statements.length; i += D1_BATCH_CHUNK) {
        const chunk = statements.slice(i, i + D1_BATCH_CHUNK);
        const prepared = chunk.map((s) => bind(s.sql, s.params ?? []));
        const chunkRes = await db.batch(prepared);
        for (const r of chunkRes) {
          results.push({ changes: Number(r.meta?.changes ?? 0) });
        }
      }
      return results;
    },
  };
}

const ready = new WeakMap<D1DatabaseLike, Promise<unknown>>();

/** Create what is missing from migration 0003. Everything here only adds, so an older Worker version keeps working. */
async function addMissingTables(driver: SqlDriver): Promise<void> {
  await driver.batch(EVIDENCE_TABLES.map((sql) => ({ sql })));
  for (const { table, column, type } of ADDED_COLUMNS) {
    const columns = await driver.all<{ name: string }>(`PRAGMA table_info(${table})`);
    if (columns.some((c) => c.name === column)) continue;
    try {
      await driver.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    } catch (error) {
      // Another request may have been faster
      if (!/duplicate column/i.test(String(error))) throw error;
    }
  }
}

/** The driver for a D1 binding, once its tables are complete. */
export async function openD1(db: D1DatabaseLike): Promise<SqlDriver> {
  const driver = createD1Driver(db);
  let setup = ready.get(db);
  if (!setup) {
    setup = addMissingTables(driver);
    ready.set(db, setup);
    setup.catch(() => ready.delete(db)); // Try again on the next request
  }
  await setup;
  return driver;
}
