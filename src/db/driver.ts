/**
 * Runtime-agnostic async SQL driver implemented by:
 * - Cloudflare D1 (`src/db/d1.ts`) in production Workers / Workflows
 * - Node 22 built-in `node:sqlite` (`src/db/client.ts`) for local CLI, server & Vitest
 */
export type SqlParam = string | number | null;

export interface SqlStatement {
  sql: string;
  params?: SqlParam[];
}

export interface SqlRunResult {
  changes: number;
}

export interface SqlDriver {
  all<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  run(sql: string, params?: SqlParam[]): Promise<SqlRunResult>;
  batch(statements: SqlStatement[]): Promise<SqlRunResult[]>;
}
