import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import type { CollectorRunResult, PillarId, RawItemInput } from "../types.js";
import { sourceRole, THEME_WINDOW_DAYS } from "../pipeline/evidence.js";
import { mapWithConcurrency } from "../utils/http.js";
import { atlassianMarketplaceReviewsCollector, shopifyAppReviewsCollector, woocommerceMarketplaceCollector } from "./marketplaces.js";
import { pillar1Collectors } from "./pillar1-pain.js";
import { pillar2Collectors } from "./pillar2-reviews.js";
import { pillar3Collectors } from "./pillar3-dev.js";
import { pillar4Collectors } from "./pillar4-commercial.js";
import { pillar5Collectors } from "./pillar5-hiring.js";
import { pillar6Collectors } from "./pillar6-regulatory.js";
import { pillar7Collectors } from "./pillar7-procurement.js";
import { pillar8Collectors } from "./pillar8-corporate.js";
import { pillar9Collectors } from "./pillar9-complaints.js";
import { pillar10Collectors } from "./pillar10-macro.js";
import { pillar11Collectors } from "./pillar11-science.js";
import { pillar12Collectors } from "./pillar12-events.js";
import { powerupCollectors } from "./powerups.js";
import type { Collector } from "./types.js";

export const ALL_COLLECTORS: Collector[] = [
  ...pillar1Collectors,
  ...pillar2Collectors,
  woocommerceMarketplaceCollector,
  atlassianMarketplaceReviewsCollector,
  shopifyAppReviewsCollector,
  ...pillar3Collectors,
  ...pillar4Collectors,
  ...pillar5Collectors,
  ...pillar6Collectors,
  ...pillar7Collectors,
  ...pillar8Collectors,
  ...pillar9Collectors,
  ...pillar10Collectors,
  ...pillar11Collectors,
  ...pillar12Collectors,
  ...powerupCollectors,
];

export interface RunCollectorsOptions {
  collectorIds?: string[];
  pillars?: PillarId[];
  maxItemsPerCollector?: number;
  concurrency?: number;
  /** Ignore disabled-by-default / user override toggles (true when user triggers explicit collectorIds). */
  includeDisabled?: boolean;
  onResult?: (result: CollectorRunResult) => void;
}

export function isCollectorEnabled(collector: Collector, overrides: Record<string, boolean>): boolean {
  if (Object.prototype.hasOwnProperty.call(overrides, collector.descriptor.id)) {
    return Boolean(overrides[collector.descriptor.id]);
  }
  return collector.descriptor.enabledByDefault;
}

export async function runCollectors(
  config: AppConfig,
  repo: SignalRepository,
  options: RunCollectorsOptions = {},
): Promise<CollectorRunResult[]> {
  const overrides = await repo.getCollectorOverrides();
  const explicitIds = Boolean(options.collectorIds?.length);
  let selected = ALL_COLLECTORS;
  if (options.collectorIds?.length) {
    const idSet = new Set(options.collectorIds);
    selected = selected.filter((c) => idSet.has(c.descriptor.id));
  }
  if (options.pillars?.length) {
    const pSet = new Set(options.pillars);
    selected = selected.filter((c) => pSet.has(c.descriptor.pillar));
  }

  const maxItems = options.maxItemsPerCollector ?? config.maxItemsPerCollector;
  const concurrency = options.concurrency ?? 6;

  return mapWithConcurrency(selected, concurrency, async (collector) => {
    const start = Date.now();
    const enabled = isCollectorEnabled(collector, overrides);

    if (!explicitIds && !options.includeDisabled && !enabled) {
      const result: CollectorRunResult = {
        collectorId: collector.descriptor.id,
        pillar: collector.descriptor.pillar,
        status: "skipped",
        fetched: 0,
        inserted: 0,
        durationMs: Date.now() - start,
        message: "Disabled (opt-in / muted in Sources)",
      };
      await repo.logCollectorRun(result);
      options.onResult?.(result);
      return result;
    }

    if (!collector.isConfigured(config)) {
      const result: CollectorRunResult = {
        collectorId: collector.descriptor.id,
        pillar: collector.descriptor.pillar,
        status: "skipped",
        fetched: 0,
        inserted: 0,
        durationMs: Date.now() - start,
        message: `Requires env: ${(collector.descriptor.requiredEnv ?? []).join(", ")}`,
      };
      await repo.logCollectorRun(result);
      options.onResult?.(result);
      return result;
    }

    try {
      const issues: string[] = [];
      let productCount = 0;
      const collected = await collector.collect({
        config,
        repo,
        maxItems,
        reportIssue: (error) => issues.push(errorMessage(error)),
        saveProducts: async (products) => {
          await repo.saveMarketProducts(products);
          productCount += products.length;
        },
      });
      // What people say only counts while it is current, so a statement needs a date
      const oldest = start - THEME_WINDOW_DAYS * 86_400_000;
      const age = (i: RawItemInput) => (sourceRole(i.source) === "people" ? Date.parse(i.publishedAt ?? "") : start);
      const undated = collected.filter((i) => Number.isNaN(age(i))).length;
      const items = collected.filter((i) => age(i) >= oldest);
      // Votes and the vendor's answer change, so requests that are stored already are brought up to date
      await repo.updateRequests(collected.filter((i) => i.metadata?.votes !== undefined && !Number.isNaN(age(i))));
      const inserted = await repo.insertRawItems(items);
      const fetched = items.length + productCount;
      // Some sources of statements also store products. Those must not hide that nobody's words could be read
      const found = sourceRole(collector.descriptor.id) === "people" ? items.length : fetched;
      const message = [
        ...(issues.length > 0 ? [issues.length === 1 ? issues[0] : `${issues.length} requests failed, for example: ${issues[0]}`] : []),
        ...(undated > 0 ? [`${undated} of ${collected.length} items left out because they have no readable date`] : []),
      ].join("; ");
      const result: CollectorRunResult = {
        collectorId: collector.descriptor.id,
        pillar: collector.descriptor.pillar,
        status: found === 0 && message ? "error" : "ok",
        fetched,
        inserted,
        durationMs: Date.now() - start,
        ...(message ? { message: message.slice(0, 220) } : {}),
      };
      await repo.logCollectorRun(result);
      options.onResult?.(result);
      return result;
    } catch (error) {
      const result: CollectorRunResult = {
        collectorId: collector.descriptor.id,
        pillar: collector.descriptor.pillar,
        status: "error",
        fetched: 0,
        inserted: 0,
        durationMs: Date.now() - start,
        message: errorMessage(error).slice(0, 220),
      };
      await repo.logCollectorRun(result);
      options.onResult?.(result);
      return result;
    }
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function getCollectorCatalog(config: AppConfig, overrides: Record<string, boolean> = {}) {
  return ALL_COLLECTORS.map((c) => ({
    ...c.descriptor,
    configured: c.isConfigured(config),
    enabled: isCollectorEnabled(c, overrides),
  }));
}
