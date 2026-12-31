import { checkPublicHttpUrlResolved } from "./net.js";

export interface FetchOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** Number of retries AFTER the first attempt (only for retryable failures). Default 1. */
  retries?: number;
  /** How many of those retries may follow a timeout. Default: all of them. */
  timeoutRetries?: number;
  /** Base delay for exponential backoff (ms). Default 500. */
  retryBaseMs?: number;
  userAgent?: string;
  /** Validate initial URL and every redirect hop against SSRF rules (use for user-supplied URLs). */
  publicOnly?: boolean;
  /** Maximum redirect hops followed when `publicOnly` is true (default 5). */
  maxRedirects?: number;
}

const DEFAULT_UA = "SignalRadar/1.0 (https://github.com/local/signal-radar; contact@signalradar.local)";
const MAX_RETRY_AFTER_MS = 15_000;
const MAX_BACKOFF_MS = 15_000;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

/** Statuses that are worth retrying: rate limits, transient gateway/server errors, request timeouts. */
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Structured HTTP failure. `status` is the HTTP status code; `body` holds a short response snippet
 * (useful for detecting provider-specific rejections such as unsupported `response_format`).
 */
export class HttpError extends Error {
  readonly status: number;
  readonly body: string;
  readonly retryAfterMs: number | null;
  readonly retryable: boolean;

  constructor(status: number, url: string, body: string, retryAfterMs: number | null) {
    super(`HTTP ${status} from ${redactUrl(url)}: ${body.slice(0, 180)}`);
    this.name = "HttpError";
    this.status = status;
    this.body = body;
    this.retryAfterMs = retryAfterMs;
    this.retryable = RETRYABLE_STATUS.has(status) || status >= 500;
  }
}

/** Strip query strings (which may carry API keys) and credentials from URLs before they reach logs/errors. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    u.username = "";
    u.password = "";
    if (u.search) u.search = "?…";
    return u.toString();
  } catch {
    return url.replace(/\?.*$/, "?…");
  }
}

/** Parse a `Retry-After` header (delta-seconds or HTTP-date) into ms, capped at 15s. */
export function parseRetryAfter(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, Math.round(Number(trimmed) * 1000)));
  }
  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, date - now));
  }
  return null;
}

/** Exponential backoff with full jitter: base * 2^attempt + random(0..base), capped at 15s. */
export function computeBackoffMs(attempt: number, baseMs = 500): number {
  const exp = baseMs * 2 ** attempt;
  const jitter = Math.random() * baseMs;
  return Math.min(MAX_BACKOFF_MS, Math.round(exp + jitter));
}

export function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/**
 * Decide whether an error is transient. Deterministic client errors (400/401/403/404/422 …) are NOT
 * retried — retrying them only burns quota/credits. 429, 5xx, timeouts and network failures are.
 */
export function isRetryableError(error: unknown): boolean {
  if (error instanceof HttpError) return error.retryable;
  if (isTimeoutError(error)) return true;
  if (error instanceof Error) {
    // undici network failures surface as TypeError("fetch failed") with a cause (ECONNRESET, ENOTFOUND, …)
    // (an invalid URL is also a TypeError, but deterministic — so match the undici wording only)
    if (error.name === "TypeError" && /fetch failed|terminated|other side closed/i.test(error.message)) return true;
    if (/ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|socket hang up|network|could not be resolved/i.test(error.message)) return true;
  }
  return false;
}

export async function fetchText(url: string, options: FetchOptions = {}): Promise<string> {
  const retries = Math.max(0, options.retries ?? 1);
  const timeoutMs = options.timeoutMs ?? 12_000;
  const baseMs = options.retryBaseMs ?? 500;
  const maxRedirects = Math.max(0, options.maxRedirects ?? 5);
  let lastError: unknown;
  let timeouts = 0;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      let currentUrl = url;
      let method: "GET" | "POST" = options.method ?? "GET";
      let body = options.body;
      let headers: Record<string, string> = {
        "User-Agent": options.userAgent ?? DEFAULT_UA,
        Accept: "application/json, application/xml, text/xml, text/html;q=0.9, */*;q=0.8",
        ...options.headers,
      };

      if (!options.publicOnly) {
        const response = await fetch(currentUrl, {
          method,
          headers,
          body,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) {
          const snippet = (await response.text().catch(() => "")).slice(0, 600);
          throw new HttpError(response.status, currentUrl, snippet, parseRetryAfter(response.headers.get("retry-after")));
        }
        return await response.text();
      }

      // SSRF-safe manual redirect loop: validate initial URL and every redirect hop
      for (let hop = 0; hop <= maxRedirects; hop++) {
        const safety = await checkPublicHttpUrlResolved(currentUrl);
        if (!safety.ok) {
          throw new Error(`Blocked unsafe URL (${redactUrl(currentUrl)}): ${safety.reason}`);
        }
        const response = await fetch(currentUrl, {
          method,
          headers,
          body,
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (REDIRECT_STATUS.has(response.status)) {
          await response.body?.cancel().catch(() => {});
          const location = response.headers.get("location");
          if (!location) {
            throw new HttpError(response.status, currentUrl, "Redirect missing Location header", null);
          }
          if (hop >= maxRedirects) {
            throw new Error(`Too many redirects (>${maxRedirects}) from ${redactUrl(url)}`);
          }
          const nextUrl = new URL(location, currentUrl).toString();
          if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
            const nextHeaders: Record<string, string> = {};
            for (const [k, v] of Object.entries(headers)) {
              if (k.toLowerCase() !== "authorization") nextHeaders[k] = v;
            }
            headers = nextHeaders;
          }
          if (response.status === 303) {
            method = "GET";
            body = undefined;
          }
          currentUrl = nextUrl;
          continue;
        }

        if (!response.ok) {
          const snippet = (await response.text().catch(() => "")).slice(0, 600);
          throw new HttpError(response.status, currentUrl, snippet, parseRetryAfter(response.headers.get("retry-after")));
        }
        return await response.text();
      }

      throw new Error(`Too many redirects (>${maxRedirects}) from ${redactUrl(url)}`);
    } catch (error) {
      lastError = error;
      if (attempt >= retries || !isRetryableError(error)) break;
      if (isTimeoutError(error) && ++timeouts > (options.timeoutRetries ?? retries)) break;
      const retryAfter = error instanceof HttpError ? error.retryAfterMs : null;
      await sleep(retryAfter ?? computeBackoffMs(attempt, baseMs));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const text = await fetchText(url, options);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid JSON from ${redactUrl(url)}: ${text.slice(0, 120)}`);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => worker());
  await Promise.all(workers);
  return results;
}

export interface FeedItem {
  id: string;
  title: string;
  link: string;
  summary: string;
  publishedAt?: string;
  author?: string;
  extra?: Record<string, string>;
}

/**
 * Dependency-free RSS 2.0 & Atom XML feed parser suitable for Google News,
 * Google Trends RSS, arXiv Atom, and Product Hunt Atom feeds.
 */
export function parseXmlFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  const isAtom = /<entry[\s>]/i.test(xml);
  const blockRegex = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = decodeXml(extractTag(block, "title"));
    const link = isAtom
      ? extractAtomLink(block) || decodeXml(extractTag(block, "id"))
      : decodeXml(extractTag(block, "link")) || decodeXml(extractTag(block, "guid"));
    const id = decodeXml(extractTag(block, "id") || extractTag(block, "guid")) || link || title;
    const summary = decodeXml(
      extractTag(block, "summary") ||
        extractTag(block, "description") ||
        extractTag(block, "content") ||
        "",
    );
    const publishedAt =
      decodeXml(
        extractTag(block, "published") ||
          extractTag(block, "updated") ||
          extractTag(block, "pubDate") ||
          "",
      ) || undefined;
    const author = decodeXml(extractTag(block, "name") || extractTag(block, "dc:creator") || extractTag(block, "author") || "") || undefined;
    const traffic = decodeXml(extractTag(block, "ht:approx_traffic") || "");
    const newsTitle = decodeXml(extractTag(block, "ht:news_item_title") || "");

    const extra: Record<string, string> = {};
    if (traffic) extra.approxTraffic = traffic;
    if (newsTitle) extra.newsHeadline = newsTitle;

    if (title || link) {
      items.push({ id, title, link, summary, publishedAt, author, extra });
    }
  }
  return items;
}

function extractTag(block: string, tag: string): string {
  const escaped = tag.replace(/[:.]/g, "\\$&");
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i");
  const m = re.exec(block);
  if (!m) return "";
  return m[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1").trim();
}

function extractAtomLink(block: string): string {
  const alt = /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i.exec(block);
  if (alt) return decodeXml(alt[1]);
  const anyHref = /<link\b[^>]*href=["']([^"']+)["']/i.exec(block);
  return anyHref ? decodeXml(anyHref[1]) : "";
}

export function decodeXml(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .trim();
}
