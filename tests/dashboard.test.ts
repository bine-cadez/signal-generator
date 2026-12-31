import { afterEach, describe, expect, it, vi } from "vitest";
import type { SignalRepository } from "../src/db/repository.js";
import { createApp, type JobState } from "../src/server/app.js";
import { renderDashboardHtml } from "../src/web/dashboard.js";
import { critique, offlineConfig, repoWithTheme, reviews, stubLlm, writeBriefs } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

interface Page {
  html(id: string): string;
  run(code: string): unknown;
}

/** Runs the page's own script against the real API. The elements only remember what is written into them. */
async function openDashboard(repo: SignalRepository, { values = {}, lastJob = null }: { values?: Record<string, string>; lastJob?: JobState | null } = {}): Promise<Page> {
  const jobBackend = { launch: () => Promise.reject(new Error("not used")), getSnapshot: async () => ({ currentJob: null, lastJob }) };
  const { app } = createApp({ ...offlineConfig(), dashboardPassword: undefined }, repo, { jobBackend });
  const elements = new Map<string, Record<string, unknown>>();
  const element = (id: string) => {
    const known = elements.get(id) ?? {
      innerHTML: "",
      textContent: "",
      value: values[id] ?? "",
      style: {},
      dataset: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {},
      removeAttribute() {},
      addEventListener() {},
      querySelectorAll: () => [],
    };
    elements.set(id, known);
    return known;
  };
  const document = { getElementById: element, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, body: element("body"), activeElement: null };
  const page = renderDashboardHtml();
  const script = page.slice(page.lastIndexOf("<script>") + 8, page.lastIndexOf("</script>"));
  const start = new Function("document", "window", "fetch", "setTimeout", "setInterval", `${script}\nreturn { ready: refreshAll(), run: (code) => eval(code) };`);
  const { ready, run } = start(document, { addEventListener() {} }, (path: string, init?: RequestInit) => app.request(path, init), () => 0, () => 0);
  await ready;
  return { html: (id) => String(elements.get(id)?.innerHTML ?? ""), run };
}

describe("dashboard", () => {
  it("shows an idea with the checks its evidence passed and the strongest argument against it", async () => {
    const repo = await repoWithTheme();
    stubLlm();
    await writeBriefs(repo);
    const { html } = await openDashboard(repo);
    expect(html("errorHost")).toBe("");
    expect(html("content")).toContain("Complete timesheet export for Jira payroll");
    expect(html("content")).toContain("6 different people, quotes checked against the source");
    expect(html("content")).toContain("The vendor could fix its export, but has not for a year.");
    expect(html("content")).toContain("Proven problems (1)");
  });

  it("points to the proven problems when no idea survived", async () => {
    const repo = await repoWithTheme();
    stubLlm({ attack: () => critique({ tarpitVerdict: "fail", quarantineReason: "Jira already ships <b>this</b>." }) });
    await writeBriefs(repo);
    const { html, run } = await openDashboard(repo);
    expect(html("content")).toContain("1 problem has enough evidence");

    run("setOppMode('proven')");
    expect(html("content")).toContain("The timesheet export leaves out weekend entries");
    expect(html("content")).toContain("<strong>Quarantined:</strong> Critic: Jira already ships &lt;b&gt;this&lt;/b&gt;.");
  });

  it("says what a lead lacks", async () => {
    const repo = await repoWithTheme(reviews(2));
    stubLlm();
    await writeBriefs(repo);
    const { html, run } = await openDashboard(repo);
    expect(html("content")).toContain("No problem has enough evidence yet either");
    run("setOppMode('quarantined')");
    expect(html("content")).toContain("<strong>Missing:</strong> Only 2 of 3 different people with a checked quote");
  });

  it("tells a point that nobody has checked from one that failed", async () => {
    const repo = await repoWithTheme(reviews(6), undefined, { screen: () => ({ checks: [] }) });
    await writeBriefs(repo);
    const { html, run } = await openDashboard(repo);
    run("setOppMode('quarantined')");
    expect(html("content")).toContain("<strong>Not checked:</strong> No model has said yet whether someone other than the vendor could solve this");
  });

  it("warns about a failed run, retired models and silent sources", async () => {
    const repo = await repoWithTheme();
    const lastJob: JobState = { id: "j1", kind: "cron_pipeline", status: "failed", phase: "done", startedAt: "2026-12-30T08:00:00Z", finishedAt: "2026-12-30T08:01:00Z", error: "No brief could be written; all 12 attempts failed.", summary: null, report: null };
    await repo.setSetting("llm_preflight", { warnings: ["claude-sonnet-4 is no longer available"] });
    for (let i = 0; i < 3; i++) {
      await repo.logCollectorRun({ collectorId: "hn_algolia", pillar: "1_direct_pain", status: "ok", fetched: 0, inserted: 0, durationMs: 1 });
    }
    const { html } = await openDashboard(repo, { lastJob });
    expect(html("errorHost")).toContain("<strong>The last run failed:</strong> No brief could be written; all 12 attempts failed.");
    expect(html("errorHost")).toContain("claude-sonnet-4 is no longer available");
    expect(html("errorHost")).toMatch(/Nothing in their last 3 runs: Hacker News/);
  });

  it("saves the founder's profile with the Idea Lens", async () => {
    const repo = await repoWithTheme();
    const values = { lensBuilderMode: "solo", lensMaxWeeks: "3", lensPriceBand: "$10–$50/mo", lensModels: "Marketplace app", lensProfile: "15 hours a week, no phone support" };
    const { html, run } = await openDashboard(repo, { values });
    run("switchTab('watchlists')");
    expect(html("content")).toContain('id="lensProfile"');
    await run("saveIdeaLensForm()");
    expect(await repo.getIdeaLens()).toMatchObject({ maxMvpWeeks: 3, founderProfile: "15 hours a week, no phone support" });
  });

  it("explains every ? on the page", () => {
    const html = renderDashboardHtml();
    const documented = new Set([...html.matchAll(/^ {6}'([a-z-]+)': \{$/gm)].map((m) => m[1]));
    const answeredInCode = ["pillar-info", "vector-info", "dossier-conviction", "cluster-score"];
    const asked = [...html.matchAll(/data-help="([a-z-]+)"|helpBtn\('([a-z-]+)'|help: '([a-z-]+)'/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    expect(asked.length).toBeGreaterThan(20);
    expect(asked.filter((key) => !documented.has(key) && !answeredInCode.includes(key))).toEqual([]);
  });
});
