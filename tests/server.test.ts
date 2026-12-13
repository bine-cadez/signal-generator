import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import { createApp } from "../src/server/app.js";

describe("Hono API & dashboard server", () => {
  it("serves dashboard HTML, overview, sources catalog, and watch-target CRUD", async () => {
    const db = openDatabase(":memory:");
    const repo = new SignalRepository(createSqliteDriver(db));
    const config = { ...loadConfig(), llmProvider: "none" as const, dashboardPassword: undefined };
    const { app } = createApp(config, repo);

    const homeRes = await app.request("/");
    expect(homeRes.status).toBe(200);
    const html = await homeRes.text();
    expect(html).toContain("Signal Radar");

    const overviewRes = await app.request("/api/overview");
    expect(overviewRes.status).toBe(200);
    const overview = (await overviewRes.json()) as { collectors: { total: number; freeNoKey: number } };
    expect(overview.collectors.total).toBeGreaterThanOrEqual(30);
    expect(overview.collectors.freeNoKey).toBeGreaterThanOrEqual(25);

    const sourcesRes = await app.request("/api/sources");
    expect(sourcesRes.status).toBe(200);
    const sourcesJson = (await sourcesRes.json()) as { sources: Array<{ pillar: string }> };
    const uniquePillars = new Set(sourcesJson.sources.map((s) => s.pillar));
    expect(uniquePillars.size).toBe(12);

    // Watch target CRUD
    const createRes = await app.request("/api/watch-targets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "subreddit", label: "r/plumbing", target: "plumbing" }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { target: { id: number; target: string } };
    expect(created.target.target).toBe("plumbing");

    const delRes = await app.request(`/api/watch-targets/${created.target.id}`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
  });
});
