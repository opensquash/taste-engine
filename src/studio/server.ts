import { compileProjectSnapshot } from "../graph/compile.ts";
import { makeReactionId, sha256Hex, type TasteStore } from "../ledger/store.ts";
import { createMcpContext, handleMcpRpc } from "../mcp/server.ts";
import { createTasteQueryService } from "../query.ts";
import {
  replayRorschachTrials,
  selectNextStimulusPair,
} from "../rorschach/inference.ts";
import { renderStimulusSvg } from "../rorschach/stimuli.ts";
import type { PrivacyTier, RorschachChoice, RorschachTrial, StimulusSpec } from "../schema/types.ts";
import { assertValidProjectSlug } from "../schema/validate.ts";
import { ratifyWorldviewObject } from "../worldview/ratify.ts";
import {
  assertSafeBindHost,
  checkRequestGuards,
  DEFAULT_STUDIO_HOST,
  DEFAULT_STUDIO_PORT,
  MAX_JSON_BODY_BYTES,
  MAX_MULTIPART_BODY_BYTES,
  PayloadTooLargeError,
  readBoundedJson,
  securityHeaders,
} from "./guard.ts";
import {
  renderBoardHtml,
  renderSnapshotsHtml,
  renderStudioQuietRoomHtml,
} from "./html.ts";

export interface StudioServerOptions {
  readonly host?: string;
  readonly port?: number;
  readonly authToken?: string;
  readonly allowFetch?: boolean;
  readonly enableHttpMcp?: boolean;
  readonly mcpTier?: PrivacyTier;
  readonly mcpAllowWorldview?: boolean;
}

export interface RunningStudio {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly stop: () => void;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: securityHeaders("application/json; charset=utf-8"),
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: securityHeaders("text/html; charset=utf-8"),
  });
}

export function startStudioServer(
  store: TasteStore,
  opts: StudioServerOptions = {},
): RunningStudio {
  const host = opts.host ?? DEFAULT_STUDIO_HOST;
  const requestedPort = opts.port ?? DEFAULT_STUDIO_PORT;
  const authToken = opts.authToken ?? process.env.TASTE_STUDIO_AUTH_TOKEN;

  assertSafeBindHost(host, authToken);
  store.ensureDefaultProject();

  const query = createTasteQueryService(store, { allowFetch: opts.allowFetch ?? false });
  const mcpCtx = createMcpContext(store, {
    defaultTier: opts.mcpTier ?? "scoped-lens",
    allowWorldview: opts.mcpAllowWorldview === true,
    allowFetch: opts.allowFetch ?? false,
  });

  let actualPort = requestedPort;

  const server = Bun.serve({
    hostname: host,
    port: requestedPort,
    async fetch(req: Request): Promise<Response> {
      const guardFailure = checkRequestGuards(req, { host, port: actualPort, authToken });
      if (guardFailure) return guardFailure;

      const url = new URL(req.url);
      const pathname = url.pathname;
      const projectParam = url.searchParams.get("project") || store.projects()[0]?.id || "default";

      try {
        if (req.method === "GET" && (pathname === "/healthz" || pathname === "/health")) {
          return jsonResponse({
            ok: true,
            tool: "taste-engine",
            host,
            port: actualPort,
            projects: store.projects().map((p) => p.id),
            items: store.catalogue().size,
            reactions: store.reactions().length,
            rorschachTrials: store.rorschachTrials().length,
          });
        }

        if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
          assertValidProjectSlug(projectParam);
          const projects = store.projects();
          const trials = store.rorschachTrials(projectParam);
          const post = replayRorschachTrials(trials);
          const pair = selectNextStimulusPair(post, trials.length + 1);
          const md = store.readSnapshotMarkdown(projectParam) ?? "";
          return htmlResponse(renderStudioQuietRoomHtml(projectParam, projects, pair, md));
        }

        if (req.method === "GET" && pathname === "/board") {
          assertValidProjectSlug(projectParam);
          return htmlResponse(renderBoardHtml(store, projectParam));
        }

        if (req.method === "GET" && pathname === "/snapshots") {
          assertValidProjectSlug(projectParam);
          const versions = store.listSnapshotVersions(projectParam);
          const latestCard = store.readTasteCard(projectParam);
          const latestMd = store.readSnapshotMarkdown(projectParam);
          return htmlResponse(renderSnapshotsHtml(projectParam, versions, latestCard, latestMd));
        }

        if (req.method === "GET" && pathname === "/api/projects") {
          return jsonResponse(store.projects());
        }

        if (req.method === "GET" && pathname === "/api/feed") {
          assertValidProjectSlug(projectParam);
          const n = Math.max(1, Math.min(40, Number(url.searchParams.get("n") || 12)));
          const seen = new Set(store.effectiveReactions(projectParam).map((r) => r.item_id));
          const pool = store
            .itemsForProject(projectParam)
            .filter((it) => !seen.has(it.id))
            .slice(0, n);
          return jsonResponse(pool);
        }

        if (req.method === "GET" && pathname === "/api/rorschach/next") {
          assertValidProjectSlug(projectParam);
          const trials = store.rorschachTrials(projectParam);
          const post = replayRorschachTrials(trials);
          const pair = selectNextStimulusPair(post, trials.length + 1);
          return jsonResponse({
            pair,
            svgA: renderStimulusSvg(pair.stimulusA),
            svgB: renderStimulusSvg(pair.stimulusB),
            trialCount: trials.length,
          });
        }

        if (req.method === "POST" && pathname === "/api/rorschach/trial") {
          const body = await readBoundedJson<{
            project?: string;
            stimulusA?: StimulusSpec;
            stimulusB?: StimulusSpec;
            choice?: RorschachChoice;
            latencyMs?: number;
          }>(req, MAX_JSON_BODY_BYTES);
          const project = String(body.project ?? "default");
          assertValidProjectSlug(project);
          if (!store.hasProject(project)) return jsonResponse({ error: `Unknown project: ${project}` }, 400);
          if (!body.stimulusA || !body.stimulusB) return jsonResponse({ error: "Missing stimuli" }, 400);
          const choice = body.choice;
          if (choice !== "prefer_a" && choice !== "prefer_b" && choice !== "reject_both" && choice !== "skip") {
            return jsonResponse({ error: "Invalid Rorschach choice" }, 400);
          }
          const recordedAt = new Date().toISOString();
          const trial: RorschachTrial = {
            schemaVersion: 1,
            trialId: `tr-${sha256Hex(`${recordedAt}|${project}|${body.stimulusA.stimulusId}|${body.stimulusB.stimulusId}`).slice(0, 12)}`,
            project,
            stimulusA: body.stimulusA,
            stimulusB: body.stimulusB,
            choice,
            latencyMs: Number.isFinite(body.latencyMs) ? Math.max(0, Math.round(body.latencyMs!)) : 1200,
            recordedAt,
          };
          store.addRorschachTrial(trial);
          const updated = replayRorschachTrials(store.rorschachTrials(project));
          return jsonResponse({ ok: true, trial, trialCount: updated.trialCount }, 201);
        }

        if (req.method === "POST" && pathname === "/api/items") {
          const ct = (req.headers.get("content-type") ?? "").toLowerCase();
          if (ct.startsWith("multipart/form-data")) {
            const declared = Number(req.headers.get("content-length") ?? 0);
            if (declared > MAX_MULTIPART_BODY_BYTES) {
              throw new PayloadTooLargeError(MAX_MULTIPART_BODY_BYTES);
            }
            const form = await req.formData();
            const project = String(form.get("project") ?? "default");
            const text = form.get("text") ? String(form.get("text")) : undefined;
            const urlField = form.get("url") ? String(form.get("url")) : undefined;
            const title = form.get("title") ? String(form.get("title")) : undefined;
            const res = await query.queueIngest({ project, text, url: urlField, title });
            return jsonResponse(res, 201);
          }
          const body = await readBoundedJson<{ project?: string; text?: string; url?: string; title?: string }>(
            req,
            MAX_JSON_BODY_BYTES,
          );
          const res = await query.queueIngest({
            project: String(body.project ?? "default"),
            text: body.text,
            url: body.url,
            title: body.title,
          });
          return jsonResponse(res, 201);
        }

        if (req.method === "POST" && pathname === "/api/reactions") {
          const body = await readBoundedJson<{
            project?: string;
            item_id?: string;
            verdict?: "y" | "n" | "m" | null;
            note?: string;
            dwell_ms?: number;
            tags?: string[];
          }>(req, MAX_JSON_BODY_BYTES);
          const project = String(body.project ?? "default");
          const itemId = String(body.item_id ?? "");
          assertValidProjectSlug(project);
          if (!store.catalogue().has(itemId)) return jsonResponse({ error: "Unknown item_id" }, 400);
          const verdict = body.verdict ?? null;
          if (verdict !== null && verdict !== "y" && verdict !== "n" && verdict !== "m") {
            return jsonResponse({ error: "verdict must be y, n, m, or null" }, 400);
          }
          const ts = new Date().toISOString();
          const noteText = String(body.note ?? "").slice(0, 4000);
          const row = store.addReaction({
            id: makeReactionId(`${ts}|${project}|${itemId}|${Math.random()}`),
            item_id: itemId,
            project,
            session: "studio-quiet-room",
            ts,
            dwell_ms: Number.isFinite(body.dwell_ms) ? Math.max(0, Math.round(body.dwell_ms!)) : null,
            verdict,
            note: { text: noteText, via: noteText ? "typed" : "none" },
            tags: Array.isArray(body.tags) ? body.tags.map(String).slice(0, 12) : [],
          });
          return jsonResponse(row, 201);
        }

        if (req.method === "POST" && pathname === "/api/worldview") {
          const body = await readBoundedJson<unknown>(req, MAX_JSON_BODY_BYTES);
          const ratified = ratifyWorldviewObject(body);
          store.saveWorldview(ratified);
          return jsonResponse({ ok: true, sensitivity: ratified.sensitivity, ratifiedAt: ratified.ratifiedAt }, 201);
        }

        if (req.method === "POST" && pathname === "/api/compile") {
          const body = await readBoundedJson<{ project?: string }>(req, MAX_JSON_BODY_BYTES);
          const project = String(body.project ?? "default");
          const compiled = compileProjectSnapshot(store, project);
          return jsonResponse({
            ok: true,
            version: compiled.version,
            kind: compiled.card.kind,
            claims: compiled.card.claims.length,
            proposals: compiled.card.proposals.length,
            markdown: compiled.markdown,
          });
        }

        if (opts.enableHttpMcp !== false && req.method === "POST" && pathname === "/mcp") {
          const rpcReq = await readBoundedJson<unknown>(req, MAX_JSON_BODY_BYTES);
          const rpcResp = await handleMcpRpc(mcpCtx, rpcReq);
          return jsonResponse(rpcResp ?? { ok: true });
        }

        return jsonResponse({ error: "Not Found" }, 404);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          return jsonResponse({ error: err.message }, 413);
        }
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    },
  });

  actualPort = server.port ?? requestedPort;

  return {
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    stop: () => server.stop(true),
  };
}
