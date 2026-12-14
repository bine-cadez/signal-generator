import type { AppConfig } from "../config.js";
import type { SignalRepository } from "../db/repository.js";
import type { CollectorRunResult, PillarId } from "../types.js";
import { mapWithConcurrency } from "../utils/http.js";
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
      const items = await collector.collect({ config, repo, maxItems });
      const inserted = await repo.insertRawItems(items);
      const result: CollectorRunResult = {
        collectorId: collector.descriptor.id,
        pillar: collector.descriptor.pillar,
        status: "ok",
        fetched: items.length,
        inserted,
        durationMs: Date.now() - start,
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
        message: error instanceof Error ? error.message.slice(0, 220) : String(error),
      };
      await repo.logCollectorRun(result);
      options.onResult?.(result);
      return result;
    }
  });
}

export function getCollectorCatalog(config: AppConfig, overrides: Record<string, boolean> = {}) {
  return ALL_COLLECTORS.map((c) => ({
    ...c.descriptor,
    configured: c.isConfigured(config),
    enabled: isCollectorEnabled(c, overrides),
  }));
}
