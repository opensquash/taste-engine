import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileProjectSnapshot } from "../src/graph/compile.ts";
import { commitBatchToStore, createDefaultIngestContext } from "../src/ingest/adapter.ts";
import { bookmarksModalityAdapter } from "../src/ingest/bookmarks.ts";
import { musicModalityAdapter } from "../src/ingest/music.ts";
import { TasteStore } from "../src/ledger/store.ts";
import { exportLensArtifact } from "../src/lenses/index.ts";
import { createMcpContext, handleMcpRpc } from "../src/mcp/server.ts";
import { parseRatifiedWorldviewYaml } from "../src/worldview/ratify.ts";

describe("privacy, PII, and worldview three-tier redaction proofs", () => {
  test("zero leaks of canary worldview, private hosts, query tokens, IPs, and emails across all non-full lenses and default MCP", async () => {
    const dir = mkdtempSync(join(tmpdir(), "taste-privacy-"));
    try {
      const store = new TasteStore(dir);
      store.ensureDefaultProject("default", "Default");
      const ctx = createDefaultIngestContext("default", { now: "2026-04-01T00:00:00Z" });

      const canaryWorldview = "PRIVATELITURGICALCANARYALPHA77";
      const canaryRedline = "CANARYRHETORICALREDLINEOMEGA88";
      const canaryHost = "vault.intranet.local";
      const canaryToken = "supersecretquerytoken42";
      const canaryIp = "203.0.113.42";
      const canaryEmail = "privatelistener@example.org";

      const musicBatch = musicModalityAdapter.ingest(
        {
          kind: "spotify-gdpr",
          bundle: {
            streamingHistory: [
              {
                ms_played: 210_000,
                master_metadata_album_artist_name: "Krautrock Ensemble",
                master_metadata_track_name: "Track One",
                skipped: false,
                ts: "2026-03-01T23:00:00Z",
                ip_addr_decrypted: canaryIp,
                username: canaryEmail,
              } as never,
            ],
          },
        },
        ctx,
      );
      commitBatchToStore(store, musicBatch);

      const bmBatch = bookmarksModalityAdapter.ingest(
        {
          kind: "netscape-html",
          html: `
            <H3>Research</H3>
            <A HREF="https://design.example.org/essay?api_key=${canaryToken}">Design Essay by ${canaryEmail} from ${canaryIp}</A>
            <A HREF="http://${canaryHost}/private">Internal Host</A>
          `,
        },
        ctx,
      );
      commitBatchToStore(store, bmBatch);

      const worldview = parseRatifiedWorldviewYaml(`
schemaVersion: 1
sensitivity: private-full
ratifiedByUser: true
ratifiedAt: "2026-04-01T00:00:00Z"
epistemicPostures:
  - posture: "${canaryWorldview}"
traditionsAndAnchors:
  - tradition: "Contemplative discipline (${canaryWorldview})"
    relationship: practicing
    anchorTexts: ["Anchor Canon"]
ethicalCommitments:
  - commitment: "Stewardship"
rhetoricalRedLines:
  - pattern: "${canaryRedline}"
productiveTensions:
  - poleA: "Logic"
    poleB: "Mystery"
    synthesisNote: "Held together"
`);
      store.saveWorldview(worldview);

      const compiled = compileProjectSnapshot(store, "default", {
        batches: [musicBatch, bmBatch],
        worldview,
      });

      const nonFullLenses = [
        "public-card",
        "os-theme",
        "ui-design",
        "web-profile",
        "ai-art",
        "media-discovery",
        "writing-thought",
        "agent-context",
      ] as const;

      for (const lens of nonFullLenses) {
        const artifact = exportLensArtifact(compiled.graph, compiled.card, { lens });
        const blob = Object.values(artifact.files).join("\n");
        expect(blob).not.toContain(canaryWorldview);
        expect(blob).not.toContain(canaryRedline);
        expect(blob).not.toContain(canaryHost);
        expect(blob).not.toContain(canaryToken);
        expect(blob).not.toContain(canaryIp);
        expect(blob).not.toContain(canaryEmail);
        expect(artifact.metadata.worldviewIncluded).toBe(false);
      }

      // Default MCP taste.snapshot MUST NOT leak worldview or private strings.
      const mcpCtx = createMcpContext(store);
      const rpc = await handleMcpRpc(mcpCtx, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "taste.snapshot", arguments: { project: "default" } },
      });
      const mcpText = JSON.stringify(rpc);
      expect(mcpText).not.toContain(canaryWorldview);
      expect(mcpText).not.toContain(canaryHost);
      expect(mcpText).not.toContain(canaryToken);
      expect(mcpText).not.toContain(canaryIp);

      // Explicit opt-in includes worldview in scoped lens (writing-thought)
      const writingOptIn = exportLensArtifact(compiled.graph, compiled.card, {
        lens: "writing-thought",
        includeWorldview: true,
      });
      expect(writingOptIn.metadata.worldviewIncluded).toBe(true);
      expect(Object.values(writingOptIn.files).join("\n")).toContain(canaryWorldview);

      // public-card requires DOUBLE opt-in (--include-worldview AND --allow-public-worldview)
      const publicSingle = exportLensArtifact(compiled.graph, compiled.card, {
        lens: "public-card",
        includeWorldview: true,
      });
      expect(publicSingle.metadata.worldviewIncluded).toBe(false);
      expect(Object.values(publicSingle.files).join("\n")).not.toContain(canaryWorldview);

      const publicDouble = exportLensArtifact(compiled.graph, compiled.card, {
        lens: "public-card",
        includeWorldview: true,
        allowPublicWorldview: true,
      });
      expect(publicDouble.metadata.worldviewIncluded).toBe(true);
      expect(Object.values(publicDouble.files).join("\n")).toContain(canaryWorldview);

      // full lens (private-full) carries ratified worldview.
      const full = exportLensArtifact(compiled.graph, compiled.card, { lens: "full" });
      expect(full.metadata.worldviewIncluded).toBe(true);
      expect(full.files["TASTE.md"]).toContain(canaryWorldview);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
