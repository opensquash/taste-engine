#!/usr/bin/env bun
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { runMcpStdio } from "../scripts/mcp-stdio.ts";
import { runOfflineDemo } from "./demo/fixtures.ts";
import { evaluateHoldout } from "./engine/predict.ts";
import { compileProjectSnapshot } from "./graph/compile.ts";
import { diffTasteSnapshots } from "./graph/diff.ts";
import { commitBatchToStore, createDefaultIngestContext } from "./ingest/adapter.ts";
import { artModalityAdapter } from "./ingest/art.ts";
import { bookmarksModalityAdapter } from "./ingest/bookmarks.ts";
import { booksModalityAdapter } from "./ingest/books.ts";
import { moviesModalityAdapter } from "./ingest/movies.ts";
import { musicModalityAdapter } from "./ingest/music.ts";
import { makeReactionId, resolveStoreDir, TasteStore } from "./ledger/store.ts";
import { AVAILABLE_LENSES, exportLensArtifact, isSupportedLens } from "./lenses/index.ts";
import { createTasteQueryService } from "./query.ts";
import type { PrivacyTier, SpotifyArchiverV1Snapshot } from "./schema/types.ts";
import { assertValidProjectSlug } from "./schema/validate.ts";
import { assertContainedPath, assertSafeRelativePath } from "./security/paths.ts";
import { DEFAULT_STUDIO_HOST, DEFAULT_STUDIO_PORT } from "./studio/guard.ts";
import { startStudioServer } from "./studio/server.ts";
import { parseRatifiedWorldviewYaml } from "./worldview/ratify.ts";

export const CLI_VERSION = "1.0.0";
export const EXIT_OK = 0;
export const EXIT_FAIL = 1;
export const EXIT_USAGE = 2;

const HELP_TEXT = `taste (taste-engine v${CLI_VERSION})
Zero-dependency Personal Taste Ledger, Quiet Room Rorschach studio, held-out validator, and privacy-tiered TASTE.md compiler.

Usage:
  taste <command> [options]

Commands:
  demo        Run 30-second zero-GPU, zero-API-key 7-modality offline demo
  init        Initialize store directory and project lens
  ingest      Ingest offline archive (music, bookmarks, art, books, movies)
  react       Record an explicit human reaction (y|n|m) + optional note
  eval        Run chronological 80/20 held-out predictive validation
  compile     Run Scribe -> Miner -> Ballot -> TasteGraphV1 + TasteCardV1 + TASTE.md
  diff        Compare two compiled snapshot versions (<v1> <v2>)
  export      Export privacy-tiered lens (${AVAILABLE_LENSES.join(", ")})
  query       Query similar items or latest redacted snapshot
  worldview   Ratify and load opt-in private-full worldview.yaml
  studio      Launch hardened Quiet Room + Rorschach Studio (default 127.0.0.1:${DEFAULT_STUDIO_PORT})
  mcp         Run read-only 4-tool MCP JSON-RPC 2.0 stdio server

Global Options:
  --dir <dir>               Store directory (default: $TASTE_ENGINE_DIR or ./data)
  --project <id>            Project lens slug (default: default)
  --json                    Emit machine-readable JSON on stdout
  --help, -h                Show help and exit 0
  --version, -v             Show version and exit 0
`;

interface ParsedArgs {
  readonly command: string | null;
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, string | boolean>;
  readonly error?: string;
}

const VALUE_FLAGS = new Set([
  "dir",
  "project",
  "name",
  "modality",
  "format",
  "file",
  "item",
  "verdict",
  "note",
  "tags",
  "lens",
  "out",
  "text",
  "k",
  "host",
  "port",
  "auth-token",
  "tier",
  "max-tokens",
]);

const BOOLEAN_FLAGS = new Set([
  "json",
  "help",
  "version",
  "include-worldview",
  "allow-public-worldview",
  "allow-fetch",
]);

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === "-h" || tok === "--help") {
      flags.set("help", true);
      continue;
    }
    if (tok === "-v" || tok === "--version") {
      flags.set("version", true);
      continue;
    }
    if (tok.startsWith("--")) {
      const eqIdx = tok.indexOf("=");
      const name = eqIdx > 0 ? tok.slice(2, eqIdx) : tok.slice(2);
      if (BOOLEAN_FLAGS.has(name)) {
        flags.set(name, true);
        continue;
      }
      if (VALUE_FLAGS.has(name)) {
        const val = eqIdx > 0 ? tok.slice(eqIdx + 1) : argv[++i];
        if (val === undefined) {
          return { command: null, positionals, flags, error: `Missing value for --${name}` };
        }
        flags.set(name, val);
        continue;
      }
      return { command: null, positionals, flags, error: `Unknown flag: --${name}` };
    }
    if (tok.startsWith("-")) {
      return { command: null, positionals, flags, error: `Unknown flag: ${tok}` };
    }
    positionals.push(tok);
  }

  return {
    command: positionals[0] ?? null,
    positionals: positionals.slice(1),
    flags,
  };
}

function strFlag(flags: ReadonlyMap<string, string | boolean>, name: string): string | undefined {
  const v = flags.get(name);
  return typeof v === "string" ? v : undefined;
}

function boolFlag(flags: ReadonlyMap<string, string | boolean>, name: string): boolean {
  return flags.get(name) === true;
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    process.stderr.write(`taste: ${parsed.error}\n`);
    return EXIT_USAGE;
  }
  if (boolFlag(parsed.flags, "version")) {
    process.stdout.write(`${CLI_VERSION}\n`);
    return EXIT_OK;
  }
  if (boolFlag(parsed.flags, "help") || !parsed.command) {
    process.stdout.write(HELP_TEXT);
    return EXIT_OK;
  }

  const asJson = boolFlag(parsed.flags, "json");
  const project = strFlag(parsed.flags, "project") ?? "default";
  const dir = resolveStoreDir(strFlag(parsed.flags, "dir"));

  try {
    switch (parsed.command) {
      case "demo": {
        const report = runOfflineDemo();
        if (asJson) {
          process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        } else {
          process.stdout.write(
            [
              `taste-engine offline demo (${report.durationMs}ms · 0 GPU · 0 API keys)`,
              `  modalities (${report.modalitiesPresent.length}/7): ${report.modalitiesPresent.join(", ")}`,
              `  snapshots: v${report.snapshotV1.version} (${report.snapshotV1.kind}, ${report.snapshotV1.claims} claims) -> v${report.snapshotV2.version} (${report.snapshotV2.kind}, ${report.snapshotV2.claims} claims, ${report.snapshotV2.proposals} WCAG AA ballot proposals)`,
              `  non-monotonic polish curve detected: ${report.nonMonotonicPolishDetected}`,
              `  held-out 80/20 eval (n=${report.holdoutValidation.nTest}): kNN-7=${Math.round(report.holdoutValidation.knn7 * 100)}% centroid=${Math.round(report.holdoutValidation.centroid * 100)}% vs chance=${Math.round(report.holdoutValidation.majorityBaseline * 100)}% (lift +${Math.round(report.holdoutValidation.liftOverChance * 100)}%)`,
              `  diff: reactions ${report.diff.reactionDelta >= 0 ? "+" : ""}${report.diff.reactionDelta} · bedrock=${report.diff.bedrockAxes.length} · rising=${report.diff.risingAxes.length} · fading=${report.diff.fadingAxes.length}`,
              `  exports: os-theme=[${report.exports.osThemeFiles.join(", ")}] · ai-art negatives=${report.exports.aiArtNegativeCount} · agent-context=${report.exports.agentContextTokens} tokens (<=900) · public-card SVG=${report.exports.publicCardSvgBytes} bytes`,
              `  redaction proof: passed=${report.redactionProof.passed} (worldviewLeaks=${report.redactionProof.worldviewLeaksInPublicCard}, privateHostLeaks=${report.redactionProof.privateHostLeaksInPublicCard}, tokenLeaks=${report.redactionProof.tokenLeaksInPublicCard}, injectionSurviving=${report.redactionProof.injectionDirectivesSurviving})`,
            ].join("\n") + "\n",
          );
        }
        return report.redactionProof.passed ? EXIT_OK : EXIT_FAIL;
      }

      case "init": {
        assertValidProjectSlug(project);
        const store = new TasteStore(dir);
        const proj = store.ensureDefaultProject(project, strFlag(parsed.flags, "name") ?? project);
        const out = { ok: true, dir: store.dir, project: proj };
        process.stdout.write(asJson ? `${JSON.stringify(out, null, 2)}\n` : `Initialized ${proj.id} at ${store.dir}\n`);
        return EXIT_OK;
      }

      case "ingest": {
        const modality = strFlag(parsed.flags, "modality");
        const file = strFlag(parsed.flags, "file");
        const format = strFlag(parsed.flags, "format");
        if (!modality || !file) {
          process.stderr.write("taste ingest requires --modality <music|bookmarks|art|books|movies> and --file <file>\n");
          return EXIT_USAGE;
        }
        const store = new TasteStore(dir);
        store.ensureDefaultProject(project);
        const ctx = createDefaultIngestContext(project);
        const absFile = resolve(file);

        let batch;
        if (modality === "music") {
          const parsedJson = JSON.parse(readFileSync(absFile, "utf8")) as Record<string, unknown>;
          const isArchiver = format === "spotify-archiver-v1" || Boolean((parsedJson.manifest as { schemaVersion?: number } | undefined)?.schemaVersion === 1);
          batch = musicModalityAdapter.ingest(
            isArchiver
              ? { kind: "spotify-archiver-v1", snapshot: parsedJson as unknown as SpotifyArchiverV1Snapshot }
              : { kind: "spotify-gdpr", bundle: parsedJson },
            ctx,
          );
        } else if (modality === "bookmarks") {
          const raw = readFileSync(absFile, "utf8");
          if (format === "raindrop-json") {
            batch = bookmarksModalityAdapter.ingest({ kind: "raindrop-json", items: JSON.parse(raw) }, ctx);
          } else if (format === "raindrop-csv") {
            batch = bookmarksModalityAdapter.ingest({ kind: "raindrop-csv", csv: raw }, ctx);
          } else if (format === "arena-json") {
            batch = bookmarksModalityAdapter.ingest({ kind: "arena-json", ...(JSON.parse(raw) as object) }, ctx);
          } else if (format === "markdown-vault" || absFile.endsWith(".md")) {
            batch = bookmarksModalityAdapter.ingest({ kind: "markdown-vault", markdown: raw }, ctx);
          } else {
            batch = bookmarksModalityAdapter.ingest({ kind: "netscape-html", html: raw }, ctx);
          }
        } else if (modality === "art") {
          const raw = readFileSync(absFile, "utf8");
          batch =
            absFile.endsWith(".yaml") || absFile.endsWith(".yml") || format === "art-board-yaml"
              ? artModalityAdapter.ingest({ kind: "art-board-yaml", yaml: raw }, ctx)
              : artModalityAdapter.ingest({ kind: "art-board-json", entries: JSON.parse(raw) }, ctx);
        } else if (modality === "books") {
          const raw = readFileSync(absFile, "utf8");
          batch = booksModalityAdapter.ingest(
            { kind: format === "goodreads-csv" ? "goodreads-csv" : "storygraph-csv", csv: raw },
            ctx,
          );
        } else if (modality === "movies") {
          if (absFile.endsWith(".zip") || format === "letterboxd-zip") {
            const bytes = new Uint8Array(readFileSync(absFile));
            batch = moviesModalityAdapter.ingest({ kind: "letterboxd-zip", zipBytes: bytes }, ctx);
          } else {
            const raw = readFileSync(absFile, "utf8");
            batch = moviesModalityAdapter.ingest({ kind: "letterboxd-csv", files: { ratingsCsv: raw } }, ctx);
          }
        } else {
          process.stderr.write(`taste ingest: unsupported modality "${modality}"\n`);
          return EXIT_USAGE;
        }

        const committed = commitBatchToStore(store, batch);
        const out = { ok: true, modality, format: batch.formatName, ...committed, warnings: batch.warnings };
        process.stdout.write(asJson ? `${JSON.stringify(out, null, 2)}\n` : `Ingested ${committed.addedItems} items, ${committed.addedReactions} reactions (${modality})\n`);
        return EXIT_OK;
      }

      case "react": {
        const itemId = strFlag(parsed.flags, "item");
        const verdictRaw = strFlag(parsed.flags, "verdict");
        const noteText = strFlag(parsed.flags, "note") ?? "";
        const tagsRaw = strFlag(parsed.flags, "tags") ?? "";
        if (!itemId) {
          process.stderr.write("taste react requires --item <item_id> [--verdict y|n|m] [--note <text>]\n");
          return EXIT_USAGE;
        }
        const verdict =
          verdictRaw === "y" || verdictRaw === "n" || verdictRaw === "m"
            ? verdictRaw
            : verdictRaw === undefined
              ? null
              : null;
        if (verdictRaw !== undefined && verdict === null) {
          process.stderr.write("taste react: --verdict must be y, n, or m\n");
          return EXIT_USAGE;
        }
        const store = new TasteStore(dir);
        if (!store.hasProject(project)) throw new Error(`Unknown project: ${project}`);
        if (!store.catalogue().has(itemId)) throw new Error(`Unknown item: ${itemId}`);
        const ts = new Date().toISOString();
        const row = store.addReaction({
          id: makeReactionId(`${ts}|${project}|${itemId}|cli`),
          item_id: itemId,
          project,
          session: "cli",
          ts,
          verdict,
          note: { text: noteText, via: noteText ? "typed" : "none" },
          tags: tagsRaw ? tagsRaw.split(",").map((t) => t.trim()).filter(Boolean) : [],
        });
        process.stdout.write(asJson ? `${JSON.stringify(row, null, 2)}\n` : `Recorded reaction ${row.id} (${row.verdict ?? "note"})\n`);
        return EXIT_OK;
      }

      case "eval": {
        const store = new TasteStore(dir);
        const kRaw = strFlag(parsed.flags, "k");
        const res = evaluateHoldout(store, project, { k: kRaw ? Number(kRaw) : 7 });
        process.stdout.write(
          asJson
            ? `${JSON.stringify(res, null, 2)}\n`
            : res.ok && res.accuracy
              ? `eval ${project}: knn7=${Math.round(res.accuracy.knn7 * 100)}% centroid=${Math.round(res.accuracy.centroid * 100)}% chance=${Math.round(res.accuracy.majorityBaseline * 100)}% (n_test=${res.nTest})\n`
              : `eval ${project}: ${res.reason ?? "insufficient data"}\n`,
        );
        return res.ok ? EXIT_OK : EXIT_FAIL;
      }

      case "compile": {
        const store = new TasteStore(dir);
        store.ensureDefaultProject(project);
        const compiled = compileProjectSnapshot(store, project);
        const summary = {
          ok: true,
          project,
          version: compiled.version,
          kind: compiled.card.kind,
          claims: compiled.card.claims.length,
          proposals: compiled.card.proposals.length,
          snapshotDir: compiled.snapshotDir,
          sha256: compiled.graph.integrity.canonicalSha256,
        };
        process.stdout.write(
          asJson
            ? `${JSON.stringify(summary, null, 2)}\n`
            : `Compiled ${project} v${compiled.version} (${compiled.card.kind}, ${compiled.card.claims.length} claims, ${compiled.card.proposals.length} proposals)\n`,
        );
        return EXIT_OK;
      }

      case "diff": {
        const v1 = Number(parsed.positionals[0]);
        const v2 = Number(parsed.positionals[1]);
        if (!Number.isInteger(v1) || !Number.isInteger(v2) || v1 < 1 || v2 < 1) {
          process.stderr.write("taste diff requires two integer snapshot versions: taste diff <v1> <v2>\n");
          return EXIT_USAGE;
        }
        const store = new TasteStore(dir);
        const g1 = store.readTasteGraph(project, v1);
        const g2 = store.readTasteGraph(project, v2);
        if (!g1 || !g2) throw new Error(`Missing snapshot v${v1} or v${v2} for project "${project}"`);
        const diff = diffTasteSnapshots(g1, g2, store.readTasteCard(project, v1), store.readTasteCard(project, v2));
        process.stdout.write(
          asJson
            ? `${JSON.stringify(diff, null, 2)}\n`
            : `diff ${diff.olderSnapshotId} -> ${diff.newerSnapshotId}: reactions ${diff.reactionDelta >= 0 ? "+" : ""}${diff.reactionDelta}, bedrock=${diff.bedrockAxes.length}, rising=${diff.risingAxes.length}, fading=${diff.fadingAxes.length}\n`,
        );
        return EXIT_OK;
      }

      case "export": {
        const lens = strFlag(parsed.flags, "lens");
        if (!lens || !isSupportedLens(lens)) {
          process.stderr.write(`taste export requires --lens <${AVAILABLE_LENSES.join("|")}>\n`);
          return EXIT_USAGE;
        }
        const store = new TasteStore(dir);
        const graph = store.readTasteGraph(project);
        const card = store.readTasteCard(project);
        if (!graph || !card) throw new Error(`No compiled snapshot for project "${project}". Run \`taste compile\` first.`);
        const maxTokensRaw = strFlag(parsed.flags, "max-tokens");
        const artifact = exportLensArtifact(graph, card, {
          lens,
          includeWorldview: boolFlag(parsed.flags, "include-worldview"),
          allowPublicWorldview: boolFlag(parsed.flags, "allow-public-worldview"),
          ...(maxTokensRaw ? { maxTokens: Number(maxTokensRaw) } : {}),
        });
        const outDir = strFlag(parsed.flags, "out");
        if (outDir) {
          const absOut = resolve(outDir);
          mkdirSync(absOut, { recursive: true });
          for (const [relName, content] of Object.entries(artifact.files)) {
            const safe = assertSafeRelativePath(relName);
            const dest = assertContainedPath(absOut, safe);
            mkdirSync(dirname(dest), { recursive: true });
            writeFileSync(dest, content, "utf8");
          }
        }
        process.stdout.write(
          asJson
            ? `${JSON.stringify(artifact, null, 2)}\n`
            : `Exported lens "${lens}" (tier=${artifact.tier}, files=[${Object.keys(artifact.files).join(", ")}], tokens~=${artifact.metadata.estimatedTokens})\n`,
        );
        return EXIT_OK;
      }

      case "query": {
        const store = new TasteStore(dir);
        const service = createTasteQueryService(store);
        const text = strFlag(parsed.flags, "text") ?? parsed.positionals[0];
        if (text) {
          const kRaw = strFlag(parsed.flags, "k");
          const results = service.findSimilar(project, text, kRaw ? Number(kRaw) : 12);
          process.stdout.write(
            asJson
              ? `${JSON.stringify({ project, query: text, results }, null, 2)}\n`
              : results.map((r) => `${r.match.toFixed(3)} ${r.id} ${r.title}`).join("\n") + "\n",
          );
          return EXIT_OK;
        }
        const card = service.getLatestTasteCard(project, {
          tier: "scoped-lens",
          includeWorldview: boolFlag(parsed.flags, "include-worldview"),
        });
        if (!card) throw new Error(`No compiled snapshot for project "${project}"`);
        process.stdout.write(asJson ? `${JSON.stringify(card, null, 2)}\n` : `${card.how_to_use}\n`);
        return EXIT_OK;
      }

      case "worldview": {
        const file = strFlag(parsed.flags, "file") ?? parsed.positionals[0];
        if (!file) {
          process.stderr.write("taste worldview requires --file <worldview.yaml>\n");
          return EXIT_USAGE;
        }
        const decl = parseRatifiedWorldviewYaml(readFileSync(resolve(file), "utf8"));
        const store = new TasteStore(dir);
        store.saveWorldview(decl);
        const out = { ok: true, sensitivity: decl.sensitivity, ratifiedByUser: decl.ratifiedByUser, ratifiedAt: decl.ratifiedAt };
        process.stdout.write(asJson ? `${JSON.stringify(out, null, 2)}\n` : `Ratified private-full worldview saved at ${join(store.dir, "worldview.ratified.json")}\n`);
        return EXIT_OK;
      }

      case "studio": {
        const store = new TasteStore(dir);
        store.ensureDefaultProject(project);
        const host = strFlag(parsed.flags, "host") ?? process.env.HOST ?? DEFAULT_STUDIO_HOST;
        const port = Number(strFlag(parsed.flags, "port") ?? process.env.PORT ?? DEFAULT_STUDIO_PORT);
        const authToken = strFlag(parsed.flags, "auth-token") ?? process.env.TASTE_STUDIO_AUTH_TOKEN;
        const running = startStudioServer(store, {
          host,
          port,
          authToken,
          allowFetch: boolFlag(parsed.flags, "allow-fetch"),
        });
        process.stderr.write(`taste-engine studio listening on ${running.url} (dir=${store.dir})\n`);
        await new Promise(() => {});
        return EXIT_OK;
      }

      case "mcp": {
        const tierRaw = strFlag(parsed.flags, "tier");
        const tier: PrivacyTier =
          tierRaw === "public-card" || tierRaw === "scoped-lens" || tierRaw === "private-full"
            ? tierRaw
            : "scoped-lens";
        runMcpStdio({
          dir,
          tier,
          allowWorldview: boolFlag(parsed.flags, "include-worldview"),
          allowFetch: boolFlag(parsed.flags, "allow-fetch"),
        });
        await new Promise(() => {});
        return EXIT_OK;
      }

      default:
        process.stderr.write(`taste: unknown command "${parsed.command}". Run \`taste --help\`.\n`);
        return EXIT_USAGE;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (asJson) process.stdout.write(`${JSON.stringify({ ok: false, error: msg })}\n`);
    else process.stderr.write(`taste: ${msg}\n`);
    return EXIT_FAIL;
  }
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).then((code) => process.exit(code));
}
