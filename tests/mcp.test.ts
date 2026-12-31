import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig, type AppConfig } from "../src/config.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import { createApp } from "../src/server/app.js";
import { daysAgo, offlineConfig, repoWithTheme, stubLlm, writeBriefs } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

const URL_ = "http://localhost:3847/mcp";

function setup(overrides: Partial<AppConfig> = {}) {
  const db = openDatabase(":memory:");
  const repo = new SignalRepository(createSqliteDriver(db));
  const config: AppConfig = { ...loadConfig(), llmProvider: "none", dashboardPassword: undefined, ...overrides };
  return { ...createApp(config, repo), db, repo };
}

/** Real MCP client wired straight to the Hono app. */
async function connect(app: ReturnType<typeof setup>["app"], headers: Record<string, string> = {}) {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(URL_), {
      fetch: async (url, init) => app.request(String(url), init),
      requestInit: { headers },
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as Array<{ text: string }>)[0].text;
    return { isError: res.isError === true, text, data: () => JSON.parse(text) };
  };
  return { client, call };
}

const ping = (headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
});

describe("MCP endpoint", () => {
  it("lists tools without exposing pipeline runs", async () => {
    const { client } = await connect(setup().app);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "add_watch_target",
      "delete_watch_target",
      "export_markdown",
      "get_idea_lens",
      "get_opportunity",
      "get_overview",
      "get_pipeline_guide",
      "get_stage_prompt",
      "list_clusters",
      "list_opportunities",
      "list_paid_products",
      "list_problems",
      "list_sources",
      "list_watch_targets",
      "record_stage_result",
      "search_signals",
      "submit_evidence",
    ]);
  });

  it("carries a problem through the research pipeline", async () => {
    const repo = await repoWithTheme();
    stubLlm();
    await writeBriefs(repo);
    vi.unstubAllGlobals();
    const { app } = createApp({ ...offlineConfig(), dashboardPassword: undefined, serperApiKey: undefined }, repo);
    const { client, call } = await connect(app);

    const guide = (await call("get_pipeline_guide")).text;
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(["find_business_ideas"]);
    const { messages } = await client.getPrompt({ name: "find_business_ideas" });
    expect((messages[0].content as { text: string }).text).toContain(guide);

    const { count, problems } = (await call("list_problems")).data();
    expect(count).toBe(1);
    expect(problems[0]).toMatchObject({
      problem: "Timesheets for Jira: The timesheet export leaves out weekend entries",
      people: 6,
      status: "active",
      radarIdea: { title: "Complete timesheet export for Jira payroll" },
      rejectedBecause: null,
    });
    const { id } = problems[0];
    const { products } = (await call("list_paid_products")).data();
    expect(products[0]).toMatchObject({ marketplace: "atlassian", unhappyCustomers: 40 });

    const prompt = await call("get_stage_prompt", { stage: "competition", problemIds: [id] });
    expect(prompt.text).toMatch(/^# Stage 2 of 6: Competition/);
    expect(prompt.text).toContain(`## Problem ${id}: `);

    const page = "https://example.com/thread/7";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<p>Our weekend shifts vanish from every export we make.</p>")));
    const quote = { problemId: id, url: page, publishedAt: daysAgo(4).slice(0, 10), speaker: "customer", author: "sam" };
    const handedIn = (await call("submit_evidence", {
      quotes: [
        { ...quote, quote: "Our weekend shifts vanish from every export we make." },
        { ...quote, quote: "Our weekend shifts vanish from each export we make." },
      ],
    })).data();
    expect(handedIn.results.map((r: { status: string }) => r.status)).toEqual(["stored", "rejected"]);
    expect(handedIn.problems).toEqual([expect.objectContaining({ problemId: id, people: 7 })]);

    const verdict = { problemId: id, stage: "devils_advocate", verdict: "kill", summary: "The vendor shipped this on 3 December." };
    expect((await call("record_stage_result", verdict)).data()).toMatchObject({ recorded: true, status: "dismissed" });
    expect((await call("list_problems")).data().count).toBe(0);
    expect((await call("get_opportunity", { id })).data().stageResults).toEqual([expect.objectContaining({ stage: "devils_advocate", verdict: "kill" })]);
    expect((await call("get_stage_prompt", { stage: "ranking" })).isError).toBe(true);
    expect((await call("record_stage_result", { ...verdict, problemId: 9999 })).isError).toBe(true);
  });

  it("serves every read tool, matching the REST payloads", async () => {
    const { app } = setup();
    const { call } = await connect(app);
    expect((await call("get_overview")).data()).toEqual(await (await app.request("/api/overview")).json());
    expect((await call("list_sources")).data()).toEqual(await (await app.request("/api/sources")).json());
    expect((await call("get_idea_lens")).data()).toEqual(await (await app.request("/api/idea-lens")).json());
    expect((await call("search_signals", { q: "x", pillar: "1_direct_pain" })).data()).toEqual({ count: 0, atoms: [] });
    expect((await call("list_clusters", { includeAtoms: true })).data()).toEqual({ count: 0, clusters: [] });
    expect((await call("export_markdown")).text).toContain("# Signal Radar");
  });

  it("returns short opportunities in lists and the full dossier by id", async () => {
    const { app, repo } = setup();
    await repo.saveOpportunities([
      {
        clusterId: null,
        opportunityKey: "k1",
        title: "Permit tracker",
        businessType: "B2B Micro-SaaS",
        oneLiner: "Tracks permits",
        problemThesis: "thesis",
        whyNowTrigger: "why",
        willingnessToPayProof: "wtp",
        targetCustomer: "Contractors",
        proposedWedgeMvp: "mvp",
        monetizationModel: "sub",
        distributionChannel: "seo",
        saturationCheck: "ok",
        devilsAdvocateRisks: [],
        evidenceLinks: [],
        convictionScore: 80,
        synthesisMode: "llm",
        promptPack: "LONG PROMPT",
      },
    ]);
    const { call } = await connect(app);
    const list = (await call("list_opportunities")).data();
    expect(list.count).toBe(1);
    expect(list.opportunities[0]).not.toHaveProperty("problemThesis");
    const id = list.opportunities[0].id;

    const dossier = (await call("get_opportunity", { id })).data();
    expect(dossier).toMatchObject({ title: "Permit tracker", problemThesis: "thesis" });
    expect(dossier).not.toHaveProperty("promptPack");
    expect((await call("get_opportunity", { id, includePromptPack: true })).data().promptPack).toBe("LONG PROMPT");
    expect((await call("get_opportunity", { id: 9999 })).isError).toBe(true);
  });

  it("adds, lists and deletes watch targets without leaking snapshots", async () => {
    const { app, repo } = setup();
    const { call } = await connect(app);
    const { target } = (await call("add_watch_target", { kind: "subreddit", label: "Plumbing", target: "r/plumbing" })).data();
    expect(target.target).toBe("plumbing");
    await repo.updateWatchSnapshot(target.id, "hash", "SNAPSHOT");
    const listed = await call("list_watch_targets");
    expect(listed.text).toContain("plumbing");
    expect(listed.text).not.toContain("SNAPSHOT");
    expect((await call("delete_watch_target", { id: target.id })).isError).toBe(false);
    expect((await call("delete_watch_target", { id: target.id })).isError).toBe(true);
  });

  it("rejects SSRF targets and invalid arguments", async () => {
    const { app, repo } = setup();
    const before = (await repo.listWatchTargets()).length;
    const { call } = await connect(app);
    const ssrf = await call("add_watch_target", { kind: "rss_feed", label: "x", target: "http://169.254.169.254/latest" });
    expect(ssrf.isError).toBe(true);
    expect(ssrf.text).toContain("Rejected target URL");
    expect((await call("list_opportunities", { limit: 5000 })).isError).toBe(true);
    expect(await repo.listWatchTargets()).toHaveLength(before);
  });

  it("requires the dashboard password when one is set", async () => {
    const { app } = setup({ dashboardPassword: "s3cret-pass" });
    expect((await app.request(URL_, ping())).status).toBe(401);
    expect((await app.request(URL_, ping({ Authorization: "Bearer nope" }))).status).toBe(401);
    const { client } = await connect(app, { Authorization: "Bearer s3cret-pass" });
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  });

  it("rejects foreign origins, DNS rebinding and non-POST methods", async () => {
    const { app } = setup();
    expect((await app.request(URL_, ping())).status).toBe(200);
    expect((await app.request(URL_, ping({ Origin: "http://localhost:3847" }))).status).toBe(200);
    expect((await app.request(URL_, ping({ Origin: "https://evil.example" }))).status).toBe(403);
    expect((await app.request(URL_, ping({ Origin: "null" }))).status).toBe(403);
    expect((await app.request("http://evil.example/mcp", ping({ Origin: "http://evil.example" }))).status).toBe(403);
    const get = await app.request(URL_, { headers: { Accept: "text/event-stream" } });
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
  });
});
