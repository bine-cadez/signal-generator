export interface FetchOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  retries?: number;
  userAgent?: string;
}

const DEFAULT_UA = "SignalRadar/1.0 (https://github.com/local/signal-radar; contact@signalradar.local)";

export async function fetchText(url: string, options: FetchOptions = {}): Promise<string> {
  const retries = options.retries ?? 1;
  const timeoutMs = options.timeoutMs ?? 12_000;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        method: options.method ?? "GET",
        headers: {
          "User-Agent": options.userAgent ?? DEFAULT_UA,
          Accept: "application/json, application/xml, text/xml, text/html;q=0.9, */*;q=0.8",
          ...options.headers,
        },
        body: options.body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const snippet = (await response.text().catch(() => "")).slice(0, 180);
        throw new Error(`HTTP ${response.status} from ${url}: ${snippet}`);
      }
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await sleep(350 * (attempt + 1));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  const text = await fetchText(url, options);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid JSON from ${url}: ${text.slice(0, 120)}`);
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
    const author = decodeXml(extractTag(block, "name") || extractTag(block, "author") || "") || undefined;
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
