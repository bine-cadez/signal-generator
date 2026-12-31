import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import type { CollectorDescriptor, MarketProduct, RawItemInput } from "../types.js";

export interface CollectorContext {
  config: AppConfig;
  repo: SignalRepository;
  maxItems: number;
  /** Report a request that failed while the rest went on. With issues and no results, the run counts as failed. */
  reportIssue(error: unknown): void;
  /** Store facts about products people pay for. They count as fetched, next to the returned items. */
  saveProducts(products: MarketProduct[]): Promise<void>;
}

export interface Collector {
  descriptor: CollectorDescriptor;
  isConfigured(config: AppConfig): boolean;
  collect(ctx: CollectorContext): Promise<RawItemInput[]>;
}
