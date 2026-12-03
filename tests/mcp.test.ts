import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileProjectSnapshot } from "../src/graph/compile.ts";
import { TasteStore } from "../src/ledger/store.ts";
import { createMcpContext, handleMcpHealth, handleMcpRpc, listMcpTools } from "../src/mcp/server.ts";

describe("read-only 4-tool MCP server ('only the human reacts')", () => {
  test("exposes strictly 4 read/queue tools and rejects reaction-mutation attempts with -32602", async () => {
    const dir = mkdtempSync(join(tmpdir(), "taste-mcp-"));
    try {
      const store = new TasteStore(dir);
      store.ensureDefaultProject("default", "Default");
      compileProjectSnapshot(store, "default");

      const tools = listMcpTools().map((t) => t.name).sort();
      expect(tools).toEqual(["taste.ingest", "taste.projects", "taste.similar", "taste.snapshot"]);
      expect(handleMcpHealth().status).toBe(200);

      const ctx = createMcpContext(store);

      const init = await handleMcpRpc(ctx, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
      expect((init?.result as { serverInfo: { name: string } }).serverInfo.name).toBe("taste-engine");

      const listed = await handleMcpRpc(ctx, { jsonrpc: "2.0", id: 2, method: "tools/list" });
      expect((listed?.result as { tools: unknown[] }).tools.length).toBe(4);

      const shaBefore = store.ledgerSha256();
      const reactionsBefore = store.reactions().length;

      // Attempted reaction-filing / mutation tools MUST fail closed with JSON-RPC -32602.
      for (const badTool of ["taste.react", "taste.delete_reaction", "taste.edit_reaction", "taste.set_verdict"]) {
        const res = await handleMcpRpc(ctx, {
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: { name: badTool, arguments: { project: "default", item_id: "x", verdict: "y" } },
        });
        expect((res?.error as { code: number }).code).toBe(-32602);
      }

      expect(store.reactions().length).toBe(reactionsBefore);
      expect(store.ledgerSha256()).toBe(shaBefore);

      // taste.ingest queues sanitized text without filing any reaction.
      const ing = await handleMcpRpc(ctx, {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "taste.ingest",
          arguments: { project: "default", text: "Swiss modular grid specimen", title: "Modular Grid" },
        },
      });
      expect((ing?.result as { isError: boolean }).isError).toBe(false);
      expect(store.reactions().length).toBe(reactionsBefore);

      // taste.ingest rejects private/SSRF URLs cleanly.
      const ssrf = await handleMcpRpc(ctx, {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "taste.ingest",
          arguments: { project: "default", url: "http://169.254.169.254/latest/meta-data" },
        },
      });
      expect((ssrf?.result as { isError: boolean }).isError).toBe(true);

      // taste.similar returns ranked matches offline with zero GPU.
      const sim = await handleMcpRpc(ctx, {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "taste.similar",
          arguments: { project: "default", item_or_text: "swiss modular grid", k: 5 },
        },
      });
      expect((sim?.result as { isError: boolean }).isError).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
