import { promises as dns } from "node:dns";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig, type AppConfig } from "../src/config.js";
import { createSqliteDriver, openDatabase } from "../src/db/client.js";
import { SignalRepository } from "../src/db/repository.js";
import { createApp } from "../src/server/app.js";
import { fetchText } from "../src/utils/http.js";
import { checkPublicHttpUrl, checkPublicHttpUrlResolved, isBlockedIp } from "../src/utils/net.js";

function makeApp(overrides: Partial<AppConfig> = {}) {
  const db = openDatabase(":memory:");
  const repo = new SignalRepository(createSqliteDriver(db));
  const config: AppConfig = {
    ...loadConfig(),
    llmProvider: "none",
    serperApiKey: undefined,
    dashboardPassword: undefined,
    ...overrides,
  };
  return { ...createApp(config, repo), repo };
}

const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

describe("Dashboard access control", () => {
  const { app } = makeApp({ dashboardPassword: "s3cret-pass", dashboardUser: "admin" });

  it("rejects unauthenticated access to / and /api/* with a Basic challenge", async () => {
    for (const path of ["/", "/api/overview", "/api/opportunities", "/api/jobs/current"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain('Basic realm="Signal Radar"');
    }
    const post = await app.request("/api/run/pipeline", { method: "POST", body: "{}" });
    expect(post.status).toBe(401);
  });

  it("accepts valid Basic credentials and rejects wrong user or password", async () => {
    expect((await app.request("/", { headers: { Authorization: basic("admin", "s3cret-pass") } })).status).toBe(200);
    expect((await app.request("/", { headers: { Authorization: basic("admin", "wrong") } })).status).toBe(401);
    expect((await app.request("/", { headers: { Authorization: basic("root", "s3cret-pass") } })).status).toBe(401);
    expect((await app.request("/", { headers: { Authorization: "Basic !!!not-base64" } })).status).toBe(401);
  });

  it("accepts Bearer <password> for API callers", async () => {
    const ok = await app.request("/api/overview", { headers: { Authorization: "Bearer s3cret-pass" } });
    expect(ok.status).toBe(200);
    const bad = await app.request("/api/overview", { headers: { Authorization: "Bearer nope" } });
    expect(bad.status).toBe(401);
  });

  it("keeps GET /api/health reachable without auth but only returns minimal info", async () => {
    const anon = await app.request("/api/health");
    expect(anon.status).toBe(200);
    expect(await anon.json()).toEqual({ ok: true });

    const authed = await app.request("/api/health", { headers: { Authorization: "Bearer s3cret-pass" } });
    expect(authed.status).toBe(200);
    const body = (await authed.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body).toHaveProperty("llm");
    expect(body).toHaveProperty("cron");
    expect(body.authEnabled).toBe(true);
  });

  it("is fully open (full health details) when no password is configured", async () => {
    const { app: openApp } = makeApp({ dashboardPassword: undefined });
    expect((await openApp.request("/")).status).toBe(200);
    const health = (await (await openApp.request("/api/health")).json()) as Record<string, unknown>;
    expect(health).toHaveProperty("llm");
    expect(health.authEnabled).toBe(false);
  });
});

describe("SSRF protection on POST /api/watch-targets", () => {
  const { app } = makeApp();
  const post = (kind: string, target: string) =>
    app.request("/api/watch-targets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, label: "test", target }),
    });

  it.each([
    "http://127.0.0.1/admin",
    "http://127.8.8.8:8080/",
    "http://169.254.169.254/latest/meta-data/",
    "file:///etc/passwd",
    "ftp://example.com/feed.xml",
    "gopher://example.com/",
    "http://localhost:3847/api/health",
    "http://app.localhost/",
    "http://printer.local/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://10.0.0.5/",
    "http://172.16.4.2/",
    "http://172.31.255.255/",
    "http://192.168.1.1/",
    "http://0.0.0.0/",
    "http://2130706433/",
    "http://0x7f.0.0.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:169.254.169.254]/",
    "http://[fd12:3456::1]/",
    "http://[fe80::1]/",
    "http://user:pass@example.com/",
    "http://intranet/",
    "not a url",
  ])("blocks %s", async (target) => {
    const res = await post("pricing_page", target);
    expect(res.status).toBe(400);
  });

  it("applies the same checks to rss_feed and discourse_forum targets", async () => {
    expect((await post("rss_feed", "http://127.0.0.1/feed.xml")).status).toBe(400);
    expect((await post("discourse_forum", "http://169.254.169.254")).status).toBe(400);
  });

  it("allows valid public https:// URLs", async () => {
    const res = await post("pricing_page", "https://example.com/pricing");
    expect(res.status).toBe(201);
    const json = (await res.json()) as { target: { target: string } };
    expect(json.target.target).toBe("https://example.com/pricing");

    const ipRes = await post("discourse_forum", "https://8.8.8.8/");
    expect(ipRes.status).toBe(201);
  });

  it("validates subreddit and ATS formats", async () => {
    expect((await post("subreddit", "r/plumbing")).status).toBe(201);
    expect((await post("subreddit", "../../etc")).status).toBe(400);
    expect((await post("ats_company", "greenhouse:stripe")).status).toBe(201);
    expect((await post("ats_company", "http://127.0.0.1")).status).toBe(400);
  });

  it("classifies IP ranges correctly", () => {
    expect(isBlockedIp("172.15.0.1")).toBe(false);
    expect(isBlockedIp("172.32.0.1")).toBe(false);
    expect(isBlockedIp("8.8.8.8")).toBe(false);
    expect(isBlockedIp("2606:4700::6810:84e5")).toBe(false);
    expect(isBlockedIp("100.64.1.1")).toBe(true);
    expect(isBlockedIp("::ffff:7f00:1")).toBe(true);
    expect(isBlockedIp("64:ff9b::a9fe:a9fe")).toBe(true);
    expect(isBlockedIp("ff02::1")).toBe(true);
    expect(checkPublicHttpUrl("https://example.com./x").ok).toBe(true);
    expect(checkPublicHttpUrl("http://localhost./").ok).toBe(false);
  });
});

describe("where a hostname leads", () => {
  const lookup = vi.mocked(dns.lookup as unknown as () => Promise<Array<{ address: string; family: number }>>);
  const reason = async () => {
    const result = await checkPublicHttpUrlResolved("https://forum.example.com/t/1", 20);
    return result.ok ? null : result.reason;
  };

  it("is refused when the address is private, and also when nobody can tell", async () => {
    expect(await reason()).toBeNull();
    lookup.mockResolvedValueOnce([{ address: "93.184.215.14", family: 4 }, { address: "169.254.169.254", family: 4 }]);
    // The address itself is nobody's business
    expect(await reason()).toBe("Hostname forum.example.com leads to an address that is not public");
    lookup.mockRejectedValueOnce(new Error("getaddrinfo ENOTFOUND"));
    expect(await reason()).toBe("Hostname forum.example.com could not be resolved");
    lookup.mockReturnValueOnce(new Promise(() => {}));
    expect(await reason()).toBe("Hostname forum.example.com could not be resolved");
  });

  it("is asked before anything is sent", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    lookup.mockResolvedValueOnce([{ address: "10.0.0.7", family: 4 }]);
    await expect(fetchText("https://forum.example.com/t/1", { publicOnly: true })).rejects.toThrow(/Blocked unsafe URL/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("SSRF redirect-hop protection in fetchText(publicOnly: true)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks a public URL that redirects to a private/metadata address without fetching the internal target", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      }),
    );

    await expect(fetchText("https://8.8.8.8/start", { publicOnly: true, retries: 2 })).rejects.toThrow(
      /Blocked unsafe URL/i,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("follows safe public-to-public redirects and strips Authorization across origins", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://1.1.1.1/final" },
        }),
      )
      .mockResolvedValueOnce(new Response("ok-body", { status: 200 }));

    const text = await fetchText("https://8.8.8.8/start", {
      publicOnly: true,
      headers: { Authorization: "Bearer secret" },
    });
    expect(text).toBe("ok-body");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const secondHeaders = fetchSpy.mock.calls[1][1]?.headers as Record<string, string>;
    expect(secondHeaders.Authorization).toBeUndefined();
  });
});
