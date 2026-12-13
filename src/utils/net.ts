/**
 * Runtime-agnostic SSRF guard helpers (works in both Cloudflare Workers and Node 22 without static
 * `node:net` or `node:dns` imports). User-supplied watch targets (pricing pages, RSS feeds, Discourse
 * forums) are fetched server-side, so they must never point at loopback, private networks, link-local
 * ranges, or cloud metadata endpoints (e.g. 169.254.169.254).
 */

const BLOCKED_HOSTNAMES = new Set(["localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback", "0"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".home.arpa", ".lan"];

export type UrlSafetyResult = { ok: true; url: URL } | { ok: false; reason: string };

export function isIPv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    if (p.length > 1 && p.startsWith("0")) return false;
    const n = Number(p);
    return n >= 0 && n <= 255;
  });
}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

function inCidr4(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

const BLOCKED_V4: Array<[string, number]> = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // RFC1918
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local + cloud metadata
  ["172.16.0.0", 12], // RFC1918
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.168.0.0", 16], // RFC1918
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
];

export function isBlockedIPv4(ip: string): boolean {
  return BLOCKED_V4.some(([base, bits]) => inCidr4(ip, base, bits));
}

/** Expand an IPv6 address (optionally with embedded dotted IPv4 tail) to 8 numeric hextets. */
function expandIPv6(ip: string): number[] | null {
  let addr = ip.toLowerCase();
  const zoneIdx = addr.indexOf("%");
  if (zoneIdx >= 0) addr = addr.slice(0, zoneIdx);
  if (!addr.includes(":")) return null;

  // Convert embedded dotted IPv4 tail (::ffff:1.2.3.4) into two hextets
  const lastColon = addr.lastIndexOf(":");
  const tail = addr.slice(lastColon + 1);
  if (tail.includes(".")) {
    if (!isIPv4(tail)) return null;
    const n = ipv4ToInt(tail);
    addr = `${addr.slice(0, lastColon + 1)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }

  const parts = addr.split("::");
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(":") : [];
  const rest = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (parts.length === 1 && head.length !== 8) return null;
  if (missing < 0) return null;
  const rawHextets = [...head, ...Array(parts.length === 2 ? missing : 0).fill("0"), ...rest];
  if (rawHextets.length !== 8 || rawHextets.some((h) => !/^[0-9a-f]{1,4}$/.test(h))) return null;
  return rawHextets.map((h) => parseInt(h, 16));
}

export function isIPv6(ip: string): boolean {
  return expandIPv6(ip) !== null;
}

function isIP(host: string): number {
  if (isIPv4(host)) return 4;
  if (isIPv6(host)) return 6;
  return 0;
}

export function isBlockedIPv6(ip: string): boolean {
  const h = expandIPv6(ip);
  if (!h) return true; // unparseable → refuse
  const allZero = (from: number, to: number) => h.slice(from, to).every((x) => x === 0);

  if (allZero(0, 8)) return true; // :: unspecified
  if (allZero(0, 7) && h[7] === 1) return true; // ::1 loopback
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast

  const embeddedV4 = () => `${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`;
  // ::ffff:a.b.c.d (IPv4-mapped), ::a.b.c.d (IPv4-compatible), ::ffff:0:a.b.c.d (IPv4-translated)
  if (allZero(0, 5) && (h[5] === 0xffff || h[5] === 0)) return isBlockedIPv4(embeddedV4());
  if (allZero(0, 4) && h[4] === 0xffff && h[5] === 0) return isBlockedIPv4(embeddedV4());
  // 64:ff9b::/96 NAT64 well-known prefix
  if (h[0] === 0x64 && h[1] === 0xff9b && allZero(2, 6)) return isBlockedIPv4(embeddedV4());
  return false;
}

export function isBlockedIp(ip: string): boolean {
  if (isIPv4(ip)) return isBlockedIPv4(ip);
  if (isIPv6(ip)) return isBlockedIPv6(ip);
  return false;
}

/**
 * Synchronous, string-level check that a URL is a public http(s) URL. The WHATWG URL parser already
 * normalises exotic IPv4 encodings (`http://2130706433/`, `http://0x7f.1/`) to dotted form.
 */
export function checkPublicHttpUrl(raw: string): UrlSafetyResult {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "Invalid URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: `Protocol ${url.protocol} not allowed (only http/https)` };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "URLs with embedded credentials are not allowed" };
  }
  let host = url.hostname.toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  host = host.replace(/\.+$/, "");
  if (!host) return { ok: false, reason: "Missing hostname" };

  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    return { ok: false, reason: `Hostname ${host} is a local/internal address` };
  }
  if (isIP(host) && isBlockedIp(host)) {
    return { ok: false, reason: `Address ${host} is in a private, loopback, link-local or reserved range` };
  }
  // A bare single-label hostname (e.g. "http://intranet/") only resolves on internal networks
  if (!isIP(host) && !host.includes(".")) {
    return { ok: false, reason: `Single-label hostname ${host} is not a public host` };
  }
  return { ok: true, url };
}

/**
 * Best-effort DNS lookup:
 * - On Node.js: uses `node:dns` (dynamically imported) to reject hostnames resolving to private IPs.
 * - On Cloudflare Workers: Cloudflare's edge egress already blocks private/RFC1918/metadata IPs, so
 *   we fall back cleanly to the synchronous URL/IP validation above.
 */
async function lookupAddressesNode(host: string, timeoutMs: number): Promise<string[]> {
  const isWorkers = typeof navigator !== "undefined" && /Cloudflare-Workers/i.test(navigator.userAgent || "");
  if (isWorkers) return [];
  try {
    const dnsMod = await import("node:dns");
    if (!dnsMod?.promises?.lookup) return [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rows = await Promise.race([
      dnsMod.promises.lookup(host, { all: true, verbatim: true }).catch(() => [] as Array<{ address: string }>),
      new Promise<Array<{ address: string }>>((resolve) => {
        timer = setTimeout(() => resolve([]), timeoutMs);
        if (typeof (timer as { unref?: () => void }).unref === "function") {
          (timer as { unref: () => void }).unref();
        }
      }),
    ]);
    if (timer) clearTimeout(timer);
    return rows.map((r) => r.address);
  } catch {
    return [];
  }
}

export async function checkPublicHttpUrlResolved(raw: string, timeoutMs = 2_000): Promise<UrlSafetyResult> {
  const basic = checkPublicHttpUrl(raw);
  if (!basic.ok) return basic;
  let host = basic.url.hostname;
  if (host.startsWith("[")) host = host.slice(1, -1);
  if (isIP(host)) return basic;

  const addresses = await lookupAddressesNode(host, timeoutMs);
  const blocked = addresses.find((addr) => isBlockedIp(addr));
  if (blocked) {
    return { ok: false, reason: `Hostname ${host} resolves to non-public address ${blocked}` };
  }
  return basic;
}
