#!/usr/bin/env bun
import { createInterface } from "node:readline";
import { resolveStoreDir, TasteStore } from "../src/ledger/store.ts";
import { createMcpContext, handleMcpRpc } from "../src/mcp/server.ts";
import type { PrivacyTier } from "../src/schema/types.ts";

export function runMcpStdio(opts: {
  readonly dir?: string;
  readonly tier?: PrivacyTier;
  readonly allowWorldview?: boolean;
  readonly allowFetch?: boolean;
} = {}): void {
  const store = new TasteStore(resolveStoreDir(opts.dir));
  store.ensureDefaultProject();
  const ctx = createMcpContext(store, {
    defaultTier: opts.tier ?? "scoped-lens",
    allowWorldview: opts.allowWorldview === true,
    allowFetch: opts.allowFetch === true,
  });

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      return;
    }
    const resp = await handleMcpRpc(ctx, parsed);
    if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
  });
}

if (import.meta.main) {
  const arg = (flag: string) => {
    const idx = process.argv.indexOf(flag);
    return idx >= 0 ? process.argv[idx + 1] : undefined;
  };
  const tierRaw = arg("--tier");
  const tier: PrivacyTier =
    tierRaw === "public-card" || tierRaw === "scoped-lens" || tierRaw === "private-full"
      ? tierRaw
      : "scoped-lens";
  runMcpStdio({
    dir: arg("--dir"),
    tier,
    allowWorldview: process.argv.includes("--include-worldview"),
    allowFetch: process.argv.includes("--allow-fetch"),
  });
}
