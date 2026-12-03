import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const PRIVATE_HOST_SUFFIXES = [
  ".local",
  ".internal",
  ".localhost",
  ".lan",
  ".home",
  ".home.arpa",
  ".corp",
  ".intranet",
  ".localdomain",
];

function parseIpv4(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

export function isPrivateOrBlockedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").split("%")[0]?.toLowerCase() ?? "";
  if (clean.startsWith("::ffff:")) {
    return isPrivateOrBlockedIp(clean.slice("::ffff:".length));
  }
  const v4 = parseIpv4(clean);
  if (v4) {
    const [a, b] = v4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // RFC 1918 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // RFC 6598 CGNAT
    if (a === 127) return true; // Loopback 127.0.0.0/8
    if (a === 169 && b === 254) return true; // Link-local & cloud metadata 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918 172.16.0.0/12
    if (a === 192 && b === 168) return true; // RFC 1918 192.168.0.0/16
    if (a === 192 && b === 0) return true; // 192.0.0.0/24 & TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }
  if (isIP(clean) === 6) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA fc00::/7
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true; // Link-local fe80::/10
    }
    if (clean.startsWith("ff")) return true; // Multicast
    return false;
  }
  return false;
}

export function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase().trim();
  if (!host) return true;
  if (host === "localhost" || host === "metadata.google.internal") return true;
  for (const suffix of PRIVATE_HOST_SUFFIXES) {
    if (host.endsWith(suffix)) return true;
  }
  if (isIP(host) !== 0) {
    return isPrivateOrBlockedIp(host);
  }
  // Reject bare single-label intranet hostnames without a public TLD dot.
  if (!host.includes(".")) return true;
  return false;
}

export function scrubPublicUrl(raw: string): { readonly url: string | null; readonly droppedReason?: string } {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return { url: null, droppedReason: "empty" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { url: null, droppedReason: "malformed-url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { url: null, droppedReason: "disallowed-scheme" };
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return { url: null, droppedReason: "private-or-intranet-host" };
  }
  // Unconditionally strip credentials, query strings, and fragments before storage or projection.
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  const cleanPath = parsed.pathname.replace(/\/{2,}/g, "/");
  return { url: `${parsed.protocol}//${parsed.hostname.toLowerCase()}${parsed.port ? `:${parsed.port}` : ""}${cleanPath}` };
}

export async function assertSafeFetchUrl(raw: string): Promise<URL> {
  const scrubbed = scrubPublicUrl(raw);
  if (!scrubbed.url) {
    throw new Error(`SSRF guard blocked URL (${scrubbed.droppedReason ?? "invalid"})`);
  }
  const parsed = new URL(scrubbed.url);
  if (isIP(parsed.hostname) !== 0) {
    if (isPrivateOrBlockedIp(parsed.hostname)) {
      throw new Error("SSRF guard blocked private IP address");
    }
    return parsed;
  }
  const resolved = await lookup(parsed.hostname, { all: true });
  if (resolved.length === 0) {
    throw new Error("SSRF guard: DNS resolution returned no records");
  }
  for (const rec of resolved) {
    if (isPrivateOrBlockedIp(rec.address)) {
      throw new Error("SSRF guard blocked hostname resolving to private/internal IP");
    }
  }
  return parsed;
}
