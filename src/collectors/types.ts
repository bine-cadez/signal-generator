import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import type { CollectorDescriptor, RawItemInput } from "../types.js";

export interface CollectorContext {
  config: AppConfig;
  repo: SignalRepository;
  maxItems: number;
}

export interface Collector {
  descriptor: CollectorDescriptor;
  isConfigured(config: AppConfig): boolean;
  collect(ctx: CollectorContext): Promise<RawItemInput[]>;
}
