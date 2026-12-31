import { z } from "zod";
import type { SignalRepository } from "../db/repository.js";
import type { WatchTarget } from "../types.js";
import { checkPublicHttpUrlResolved } from "../utils/net.js";

const URL_TARGET_KINDS = new Set(["pricing_page", "rss_feed", "discourse_forum"]);

export const WatchTargetSchema = z.object({
  kind: z.enum(["pricing_page", "rss_feed", "discourse_forum", "subreddit", "ats_company"]),
  label: z.string().trim().min(1).max(120),
  target: z.string().trim().min(1).max(500),
});

export type CreateWatchTargetResult = { ok: true; target: WatchTarget } | { ok: false; error: string };

/** Validate, normalize and store a watch target. Shared by the REST API and the MCP server. */
export async function createWatchTarget(
  repo: SignalRepository,
  input: z.infer<typeof WatchTargetSchema>,
): Promise<CreateWatchTargetResult> {
  const { kind, label } = input;
  let target = input.target;

  if (URL_TARGET_KINDS.has(kind)) {
    // SSRF protection: server-side fetches must only ever reach public http(s) hosts
    const check = await checkPublicHttpUrlResolved(target);
    if (!check.ok) return { ok: false, error: `Rejected target URL: ${check.reason}` };
    target = check.url.toString();
  } else if (kind === "subreddit") {
    target = target.replace(/^\/?r\//i, "");
    if (!/^[A-Za-z0-9_]{2,32}$/.test(target)) {
      return { ok: false, error: "Subreddit must be 2-32 letters, digits or underscores (e.g. plumbing)" };
    }
  } else if (kind === "ats_company") {
    if (!/^(greenhouse|lever|ashby):[A-Za-z0-9._-]{1,100}$/i.test(target)) {
      return { ok: false, error: "ATS target must look like greenhouse:slug, lever:slug or ashby:slug" };
    }
    target = target.replace(/^(\w+):/, (_m, ats: string) => `${ats.toLowerCase()}:`);
  }

  return { ok: true, target: await repo.addWatchTarget(kind, label, target) };
}
