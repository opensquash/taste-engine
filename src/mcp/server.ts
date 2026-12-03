import type { TasteStore } from "../ledger/store.ts";
import { createTasteQueryService } from "../query.ts";
import type { PrivacyTier, TasteQueryService } from "../schema/types.ts";

export interface McpToolDef {
  readonly name: "taste.snapshot" | "taste.similar" | "taste.ingest" | "taste.projects";
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

/**
 * Strictly 4 read/queue tools ("only the human reacts").
 * Deliberately ZERO tools that file, edit, supersede, or delete a human reaction.
 */
const MCP_TOOLS: readonly McpToolDef[] = [
  {
    name: "taste.snapshot",
    description:
      "Return the latest redacted taste-card.v1.json for a project (read-only; defaults to scoped-lens and never exposes private-full worldview without explicit startup opt-in).",
    inputSchema: {
      type: "object",
      required: ["project"],
      properties: {
        project: { type: "string", description: "Project slug (e.g. default)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "taste.similar",
    description:
      "Rank stored items in a project by zero-GPU feature similarity to an item id or text query, annotated with predicted taste fit.",
    inputSchema: {
      type: "object",
      required: ["project", "item_or_text"],
      properties: {
        project: { type: "string", description: "Project slug." },
        item_or_text: { type: "string", description: "Existing item id or free-text query." },
        k: { type: "integer", minimum: 1, maximum: 50, default: 12 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "taste.ingest",
    description:
      "Queue a sanitized public URL or text specimen into a project for the human to react to later. Never files reactions and blocks private/SSRF URLs.",
    inputSchema: {
      type: "object",
      required: ["project"],
      properties: {
        project: { type: "string", description: "Project slug." },
        url: { type: "string", description: "Public HTTP(S) URL to queue." },
        text: { type: "string", description: "Text body to queue." },
        title: { type: "string", description: "Optional title." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "taste.projects",
    description: "List all taste projects (read-only).",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

export interface McpServerOptions {
  readonly defaultTier?: PrivacyTier;
  readonly allowWorldview?: boolean;
  readonly allowFetch?: boolean;
}

export interface McpContext {
  readonly query: TasteQueryService;
  readonly defaultTier: PrivacyTier;
  readonly allowWorldview: boolean;
  readonly allowFetch: boolean;
}

export function listMcpTools(): readonly McpToolDef[] {
  return MCP_TOOLS.map((t) => ({ ...t }));
}

export function createMcpContext(store: TasteStore, opts: McpServerOptions = {}): McpContext {
  const defaultTier: PrivacyTier = opts.defaultTier ?? "scoped-lens";
  return {
    query: createTasteQueryService(store, { allowFetch: opts.allowFetch ?? false }),
    defaultTier,
    allowWorldview: opts.allowWorldview === true,
    allowFetch: opts.allowFetch === true,
  };
}

export function handleMcpHealth(): { readonly status: number; readonly body: { readonly ok: true; readonly tool: string; readonly tools: readonly string[] } } {
  return {
    status: 200,
    body: {
      ok: true,
      tool: "taste-engine",
      tools: MCP_TOOLS.map((t) => t.name),
    },
  };
}

export async function callMcpTool(
  ctx: McpContext,
  toolName: string,
  rawArgs: Record<string, unknown> = {},
): Promise<unknown> {
  switch (toolName) {
    case "taste.projects":
      return { projects: ctx.query.listProjects() };

    case "taste.snapshot": {
      const project = String(rawArgs.project ?? "").trim();
      if (!project) throw new Error("project is required");
      const card = ctx.query.getLatestTasteCard(project, {
        tier: ctx.defaultTier,
        includeWorldview: ctx.allowWorldview,
      });
      if (!card) throw new Error(`No snapshot found for project: ${project}`);
      return card;
    }

    case "taste.similar": {
      const project = String(rawArgs.project ?? "").trim();
      const query = String(rawArgs.item_or_text ?? "").trim();
      const k = typeof rawArgs.k === "number" ? rawArgs.k : 12;
      if (!project) throw new Error("project is required");
      if (!query) throw new Error("item_or_text is required");
      const results = ctx.query.findSimilar(project, query, k);
      return { project, query, results };
    }

    case "taste.ingest": {
      const project = String(rawArgs.project ?? "").trim();
      if (!project) throw new Error("project is required");
      const url = typeof rawArgs.url === "string" ? rawArgs.url : undefined;
      const text = typeof rawArgs.text === "string" ? rawArgs.text : undefined;
      const title = typeof rawArgs.title === "string" ? rawArgs.title : undefined;
      if (!url && !text) throw new Error("taste.ingest requires url or text");
      return ctx.query.queueIngest({
        project,
        url,
        text,
        title,
        allowFetch: ctx.allowFetch,
      });
    }

    default:
      throw Object.assign(new Error(`Unknown or disallowed tool: ${toolName}`), { rpcCode: -32602 });
  }
}

export async function handleMcpRpc(
  ctx: McpContext,
  msg: unknown,
): Promise<Record<string, unknown> | null> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } };
  }
  const req = msg as Record<string, unknown>;
  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return {
      jsonrpc: "2.0",
      id: (req.id as string | number | null) ?? null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  const id = (req.id as string | number | null) ?? null;
  if (req.method === "notifications/initialized" || req.method === "notifications/cancelled") {
    return null;
  }

  const params = (req.params && typeof req.params === "object" ? req.params : {}) as Record<string, unknown>;

  switch (req.method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: String(params.protocolVersion ?? "2024-11-05"),
          capabilities: { tools: {} },
          serverInfo: { name: "taste-engine", version: "1.0.0" },
        },
      };

    case "ping":
      return { jsonrpc: "2.0", id, result: {} };

    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: listMcpTools() } };

    case "tools/call": {
      const toolName = String(params.name ?? "");
      if (!MCP_TOOLS.some((t) => t.name === toolName)) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32602,
            message: `Unknown or disallowed tool: ${toolName} (only read/queue tools are exposed; only the human reacts)`,
          },
        };
      }
      const toolArgs =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      try {
        const data = await callMcpTool(ctx, toolName, toolArgs);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(data) }],
            isError: false,
          },
        };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) }],
            isError: true,
          },
        };
      }
    }

    default:
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      };
  }
}
