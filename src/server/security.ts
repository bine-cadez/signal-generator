import crypto from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { AppConfig } from "../config.js";

const REALM = 'Basic realm="Signal Radar", charset="UTF-8"';

/** Constant-time string comparison: hash both sides first so lengths always match. */
export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a, "utf8").digest();
  const hb = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * Validate an Authorization header against DASHBOARD_USER / DASHBOARD_PASSWORD.
 * Accepts `Basic base64(user:password)` (browsers) and `Bearer <password>` (scripts/API callers).
 */
export function isAuthorizedHeader(header: string | undefined, config: AppConfig): boolean {
  const password = config.dashboardPassword;
  if (!password) return true;
  if (!header) return false;

  const spaceIdx = header.indexOf(" ");
  if (spaceIdx <= 0) return false;
  const scheme = header.slice(0, spaceIdx).toLowerCase();
  const value = header.slice(spaceIdx + 1).trim();

  if (scheme === "bearer") {
    return value.length > 0 && safeEqual(value, password);
  }
  if (scheme === "basic") {
    let decoded: string;
    try {
      decoded = Buffer.from(value, "base64").toString("utf8");
    } catch {
      return false;
    }
    const colon = decoded.indexOf(":");
    if (colon < 0) return false;
    const user = decoded.slice(0, colon);
    const pass = decoded.slice(colon + 1);
    // Evaluate both comparisons (no short-circuit) to avoid leaking which half was wrong
    const userOk = safeEqual(user, config.dashboardUser);
    const passOk = safeEqual(pass, password);
    return userOk && passOk;
  }
  return false;
}

/**
 * Require auth on every route when DASHBOARD_PASSWORD is set, except `GET /api/health` (which itself
 * returns only `{ ok: true }` to unauthenticated platform health checks).
 */
export function dashboardAuth(config: AppConfig): MiddlewareHandler {
  return async (c, next) => {
    if (!config.dashboardPassword) return next();
    if (c.req.path === "/api/health" && (c.req.method === "GET" || c.req.method === "HEAD")) return next();
    if (isAuthorizedHeader(c.req.header("authorization"), config)) return next();

    c.header("WWW-Authenticate", REALM);
    c.header("Cache-Control", "no-store");
    return c.json({ error: "Authentication required" }, 401);
  };
}
