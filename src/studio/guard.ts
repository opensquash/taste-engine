export const DEFAULT_STUDIO_HOST = "127.0.0.1";
export const DEFAULT_STUDIO_PORT = 4173;
export const MAX_JSON_BODY_BYTES = 256 * 1024; // 256 KiB hard JSON cap (HTTP 413)
export const MAX_MULTIPART_BODY_BYTES = 8 * 1024 * 1024; // 8 MiB hard media upload cap (HTTP 413)

export const STUDIO_CSP_HEADER =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

export interface HttpGuardOptions {
  readonly host: string;
  readonly port: number;
  readonly authToken?: string;
}

export function isLoopbackHost(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, "").toLowerCase().trim();
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}

export function assertSafeBindHost(host: string, authToken?: string): void {
  if (!isLoopbackHost(host) && (!authToken || authToken.trim().length < 16)) {
    throw new Error(
      `Refusing non-loopback bind "${host}" without explicit --auth-token (min 16 chars) or TASTE_STUDIO_AUTH_TOKEN`,
    );
  }
}

export function isAllowedHostHeader(hostHeader: string | null, boundHost: string, boundPort: number): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  const allowedHosts = new Set<string>([
    boundHost.toLowerCase(),
    `${boundHost.toLowerCase()}:${boundPort}`,
  ]);
  if (isLoopbackHost(boundHost)) {
    allowedHosts.add("127.0.0.1");
    allowedHosts.add(`127.0.0.1:${boundPort}`);
    allowedHosts.add("localhost");
    allowedHosts.add(`localhost:${boundPort}`);
    allowedHosts.add("[::1]");
    allowedHosts.add(`[::1]:${boundPort}`);
  }
  return allowedHosts.has(trimmed);
}

export function isAllowedOriginHeader(originHeader: string | null, boundHost: string, boundPort: number): boolean {
  // Missing Origin is permitted on non-CORS direct GET or CLI requests; when present it MUST match strictly.
  if (originHeader === null) return true;
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed === "null") return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const hostPort = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  return isAllowedHostHeader(hostPort, boundHost, boundPort);
}

export function securityHeaders(contentType = "application/json; charset=utf-8"): HeadersInit {
  return {
    "content-type": contentType,
    "cache-control": "no-store",
    "content-security-policy": STUDIO_CSP_HEADER,
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
  };
}

export function checkRequestGuards(
  req: Request,
  opts: HttpGuardOptions,
): Response | null {
  const hostHeader = req.headers.get("host");
  if (!isAllowedHostHeader(hostHeader, opts.host, opts.port)) {
    return new Response(JSON.stringify({ error: "Forbidden: invalid Host header" }), {
      status: 403,
      headers: securityHeaders(),
    });
  }

  const originHeader = req.headers.get("origin");
  if (!isAllowedOriginHeader(originHeader, opts.host, opts.port)) {
    return new Response(JSON.stringify({ error: "Forbidden: invalid Origin header" }), {
      status: 403,
      headers: securityHeaders(),
    });
  }

  // Require bearer token whenever non-loopback or authToken is explicitly configured.
  if (opts.authToken && !isLoopbackHost(opts.host)) {
    const auth = req.headers.get("authorization") ?? "";
    if (auth !== `Bearer ${opts.authToken}`) {
      return new Response(JSON.stringify({ error: "Unauthorized: valid Bearer token required" }), {
        status: 401,
        headers: securityHeaders(),
      });
    }
  }

  return null;
}

export class PayloadTooLargeError extends Error {
  constructor(limitBytes: number) {
    super(`Payload exceeds limit (${limitBytes} bytes)`);
  }
}

export async function readBoundedBytes(req: Request, maxBytes: number): Promise<Uint8Array> {
  const declaredLen = req.headers.get("content-length");
  if (declaredLen !== null) {
    const parsed = Number(declaredLen);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readBoundedJson<T = Record<string, unknown>>(
  req: Request,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<T> {
  const bytes = await readBoundedBytes(req, maxBytes);
  const text = new TextDecoder("utf-8").decode(bytes);
  if (!text.trim()) return {} as T;
  return JSON.parse(text) as T;
}
