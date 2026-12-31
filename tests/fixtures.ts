import { vi } from "vitest";
import { loadConfig, type AppConfig } from "../src/config.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import { createStageLlmClients } from "../src/llm/provider.js";
import { extractSignals } from "../src/pipeline/extractor.js";
import { synthesizeOpportunitiesDetailed, type SynthesizeOptions } from "../src/pipeline/synthesizer.js";
import { triangulateSignals } from "../src/pipeline/triangulator.js";
import type { MarketProduct, RawItemInput } from "../src/types.js";

export const DAY = 86_400_000;
export const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

export const memoryRepo = () => new SignalRepository(createSqliteDriver(openDatabase(":memory:")));

export const offlineConfig = (): AppConfig => loadConfig({ LLM_PROVIDER: "none" });
export const llmConfig = (env: Record<string, string> = {}): AppConfig =>
  loadConfig({ LLM_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-key", ...env });

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const marketProduct = (fields: Partial<MarketProduct> = {}): MarketProduct => ({
  anchor: "atlassian:timesheets",
  marketplace: "atlassian",
  name: "Timesheets for Jira",
  url: "https://marketplace.atlassian.com/apps/1/timesheets",
  priceFrom: 29,
  currency: "USD",
  period: "month",
  pricing: "paid",
  rating: 3.2,
  reviewCount: 100,
  unhappyCount: 40,
  installs: 5000,
  observedOn: daysAgo(1).slice(0, 10),
  ...fields,
});

/** Every sentence states the same problem in other words. */
const EXPORT_COMPLAINTS = [
  "The timesheet export drops every entry that was logged on a weekend.",
  "Weekend hours are missing whenever we export timesheets for payroll.",
  "Our timesheet export lost all Saturday entries again this month.",
  "Exported timesheets do not contain hours logged on Sundays.",
  "The export of timesheets skips weekend entries, so payroll is wrong.",
  "Weekend entries never show up in the exported timesheet.",
  "The timesheet export leaves out weekend hours and we pay people too little.",
  "Hours from weekends disappear from the timesheet export.",
];

/** Reviews of one paid product by different people who share one problem. */
export function reviews(count: number, fields: Partial<RawItemInput> = {}): RawItemInput[] {
  return Array.from({ length: count }, (_, i) => ({
    source: "atlassian_marketplace_reviews",
    externalId: `review-${i}`,
    pillar: "2_review_mining",
    defaultVectors: ["pain_friction"],
    title: "[Atlassian 2★ | Timesheets for Jira]",
    body: EXPORT_COMPLAINTS[i % EXPORT_COMPLAINTS.length],
    url: `https://marketplace.atlassian.com/apps/1/timesheets?review=${i}`,
    author: `Reviewer ${i}`,
    publishedAt: daysAgo(3 + i * 20),
    industryHint: "SMB & B2B Operations",
    metadata: { anchor: "atlassian:timesheets", speaker: "customer", appName: "Timesheets for Jira", stars: 2 },
    ...fields,
  }));
}

/**
 * The same problem in words that the patterns recognise, for tests that run without a model. Two sources,
 * because words that all items of one source share are taken for its template text.
 */
export const plainReviews = (): RawItemInput[] =>
  [
    "Weekend hours are missing from the timesheet export, so our payroll is wrong.",
    "The timesheet export is broken for us, all weekend hours are missing.",
    "Weekend hours are missing in the timesheet export again and our payroll is wrong.",
    "Our timesheet export fails to include weekend hours and payroll is wrong.",
  ].map((body, i) => ({ ...reviews(4)[i], body, source: i % 2 === 0 ? "atlassian_marketplace_reviews" : "discourse_forums" }));

type Stage = "extract" | "group" | "screen" | "write" | "attack";
const STAGE_PROMPTS: Array<[string, Stage]> = [
  ["You read posts, reviews and comments", "extract"],
  ["You get complaints and requests", "group"],
  ["You screen problems", "screen"],
  ["You turn customer evidence", "write"],
  ["You decide whether a founder", "attack"],
];

/** What a cooperative model would answer. */
const DEFAULT_REPLIES: Record<Stage, (user: string) => unknown> = {
  extract: (user) => ({
    atoms: (JSON.parse(user) as { items: Array<{ rawItemId: number; body: string }> }).items.map((item) => ({
      rawItemId: item.rawItemId,
      isActionable: true,
      speakerRole: "customer",
      signalVector: "pain_friction",
      summary: item.body,
      quoteEvidence: item.body,
      jobToBeDone: "export timesheets for payroll",
      incumbentOrTool: "Timesheets for Jira",
      keywords: ["timesheet", "export", "weekend"],
      urgencyScore: 4,
    })),
  }),
  group: (user) => ({
    problems: [{ problem: "The timesheet export leaves out weekend entries", ids: [...user.matchAll(/^(\d+) \|/gm)].map((m) => Number(m[1])) }],
  }),
  screen: (user) => ({
    checks: [...user.matchAll(/^(\d+)\. /gm)].map((m) => ({ id: Number(m[1]), solvableBy: "outsider", stakes: "money", reason: "Sell a complete export.", search: "timesheet export" })),
  }),
  write: () => ({
    noIdeaReason: null,
    citations: { sharedProblem: ["E1", "E2", "E3"], whyNow: [] },
    title: "Complete timesheet export for Jira payroll",
    businessType: "Marketplace app",
    oneLiner: "Payroll gets every logged hour, weekends included.",
    problemThesis: "Exports drop weekend entries, so payroll is wrong [E1][E2][E3].",
    targetCustomer: "Jira admins who export timesheets for payroll",
    proposedWedgeMvp: "An app that exports all entries and flags gaps.",
    difference: "Unlike [P1], it checks the export for missing days.",
    monetizationModel: "29 USD per month, the price of [P1]",
    distributionChannel: "Atlassian Marketplace",
    namedCompetitors: ["Timesheets for Jira"],
    alternativeWedges: [{ title: "Monthly export audit", businessType: "Productized service", angle: "No software to install", mvp: "A manual check" }],
    validationPlan: [{ step: "Offer the export to the reviewers for 29 USD", channel: "Marketplace reviews", goal: "3 of 10 pay" }],
    devilsAdvocateRisks: ["The vendor fixes the export"],
  }),
  attack: () => critique(),
};

/** A complete answer of the critic. */
export const critique = (fields: Record<string, unknown> = {}) => ({
  sameJob: ["P1"],
  isCoherentEvidence: true,
  tarpitVerdict: "warning",
  tarpitCheck: "The vendor could fix its export, but has not for a year.",
  scorecard: { painSeverity: 9, wtpProof: 9, timingCatalyst: 8, soloFit: 9, distributionClarity: 8, antiTarpit: 5 },
  refinedRisks: ["The vendor fixes the export"],
  quarantineReason: null,
  ...fields,
});

/**
 * Stand-in for OpenRouter. The stage is recognised by its prompt, so a test only states the replies that
 * differ from a cooperative model. A reply that throws makes the call fail. `other` answers for all other
 * hosts; without it they return an empty object, such as a marketplace search without results.
 */
export function stubLlm(replies: Partial<Record<Stage, (user: string) => unknown>> = {}, other?: (url: string) => Response | undefined) {
  const calls: Array<{ stage: Stage; model: string; user: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.includes("openrouter.ai") || !url.endsWith("/chat/completions")) return other?.(url) ?? jsonResponse({});
      const body = JSON.parse(String(init?.body)) as { model: string; messages: Array<{ role: string; content: string }> };
      const [system, user] = ["system", "user"].map((role) => body.messages.find((m) => m.role === role)?.content ?? "");
      const stage = STAGE_PROMPTS.find(([start]) => system.startsWith(start))?.[1];
      if (!stage) throw new Error(`Unknown prompt: ${system.slice(0, 80)}`);
      calls.push({ stage, model: body.model, user });
      const reply = (replies[stage] ?? DEFAULT_REPLIES[stage])(user);
      return jsonResponse({ choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, cost: 0.01 } });
    }),
  );
  return { calls, count: (stage: Stage) => calls.filter((c) => c.stage === stage).length };
}

/** A repo with one screened theme of these items. */
export async function repoWithTheme(items: RawItemInput[] = reviews(6), product = marketProduct(), replies: Parameters<typeof stubLlm>[0] = {}): Promise<SignalRepository> {
  const repo = memoryRepo();
  await repo.saveMarketProducts([product]);
  await repo.insertRawItems(items);
  stubLlm(replies);
  const { extract, synth } = createStageLlmClients(llmConfig());
  await extractSignals(repo, extract);
  await triangulateSignals(repo, { llm: extract, screenLlm: synth });
  return repo;
}

export async function writeBriefs(repo: SignalRepository, options: SynthesizeOptions = {}, env: Record<string, string> = {}) {
  const config = llmConfig(env);
  const { synth, critic, budget } = createStageLlmClients(config);
  const result = await synthesizeOpportunitiesDetailed(config, repo, synth, { criticLlm: critic, ...options });
  const all = await repo.listOpportunities({ status: "all" });
  return { result, budget, brief: all[0], all };
}
