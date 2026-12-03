import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TasteStore } from "../src/ledger/store.ts";
import { MAX_JSON_BODY_BYTES } from "../src/studio/guard.ts";
import { startStudioServer } from "../src/studio/server.ts";

describe("hardened loopback Quiet Room + Rorschach Studio server", () => {
  test("refuses non-loopback bind without --auth-token", () => {
    const dir = mkdtempSync(join(tmpdir(), "taste-studio-refuse-"));
    try {
      const store = new TasteStore(dir);
      expect(() => startStudioServer(store, { host: "0.0.0.0", port: 0 })).toThrow(/Refusing non-loopback/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("binds 127.0.0.1, enforces Host/Origin 403, 413 body cap, strict CSP, zero external CDNs, and interactive routes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "taste-studio-"));
    const store = new TasteStore(dir);
    const studio = startStudioServer(store, { host: "127.0.0.1", port: 0 });

    try {
      expect(studio.host).toBe("127.0.0.1");

      // Health endpoint + strict CSP header.
      const healthRes = await fetch(`${studio.url}/healthz`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get("content-security-policy")).toContain("default-src 'self'");
      expect(healthRes.headers.get("x-content-type-options")).toBe("nosniff");

      // Zero external http(s) CDN URLs across /, /board, and /snapshots.
      for (const route of ["/", "/board", "/snapshots"]) {
        const res = await fetch(`${studio.url}${route}`);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, "")).not.toMatch(/https?:\/\/[a-z0-9.-]+/i);
      }

      // Evil Origin returns 403 (DNS rebinding / CSRF defense).
      const evilOrigin = await fetch(`${studio.url}/api/compile`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://evil.example.com" },
        body: JSON.stringify({ project: "default" }),
      });
      expect(evilOrigin.status).toBe(403);

      // Evil Host returns 403 (DNS rebinding defense).
      const evilHost = await fetch(`${studio.url}/healthz`, {
        headers: { host: "rebind.evil.example.com" },
      });
      expect(evilHost.status).toBe(403);

      // Oversized JSON POST > 256 KiB returns 413.
      const huge = "x".repeat(MAX_JSON_BODY_BYTES + 1024);
      const tooBig = await fetch(`${studio.url}/api/items`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ project: "default", text: huge }),
      });
      expect(tooBig.status).toBe(413);

      // Valid Rorschach trial + item queue + human reaction flow.
      const nextRes = await fetch(`${studio.url}/api/rorschach/next?project=default`);
      expect(nextRes.status).toBe(200);
      const nextJson = (await nextRes.json()) as { pair: { stimulusA: unknown; stimulusB: unknown } };

      const trialRes = await fetch(`${studio.url}/api/rorschach/trial`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          project: "default",
          stimulusA: nextJson.pair.stimulusA,
          stimulusB: nextJson.pair.stimulusB,
          choice: "prefer_a",
          latencyMs: 920,
        }),
      });
      expect(trialRes.status).toBe(201);
      expect(store.rorschachTrials("default").length).toBe(1);
    } finally {
      studio.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
