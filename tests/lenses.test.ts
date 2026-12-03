import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileProjectSnapshot } from "../src/graph/compile.ts";
import { diffTasteSnapshots } from "../src/graph/diff.ts";
import { makeReactionId, TasteStore } from "../src/ledger/store.ts";
import { exportLensArtifact, synthesizeOsTheme } from "../src/lenses/index.ts";

describe("deterministic target compilers, TASTE.md, and snapshot diff", () => {
  test("produces byte-identical TASTE.md, Base16/Base24 WCAG AA os-theme, ai-art negatives, <=900 token agent-context, SVG fingerprint, and diff", () => {
    const dir = mkdtempSync(join(tmpdir(), "taste-lenses-"));
    try {
      const store = new TasteStore(dir);
      store.ensureDefaultProject("studio", "Studio");

      for (let i = 0; i < 32; i++) {
        const isYes = i % 3 !== 0;
        const id = `it-${i}`;
        store.addItem({
          id,
          modality: "image",
          signalDomain: "art",
          source: "quiet-room",
          projects: ["studio"],
          title: isYes ? `Crafted Concrete Grid ${i}` : `Glossy Plastic Gradient ${i}`,
          labels: { polish: isYes ? "crafted" : "glossy-commercial" },
          added_at: `2026-01-${String(1 + (i % 25)).padStart(2, "0")}T10:00:00Z`,
        });
        store.addReaction({
          id: makeReactionId(`lens|${i}`),
          item_id: id,
          project: "studio",
          session: "s",
          ts: `2026-01-${String(1 + (i % 25)).padStart(2, "0")}T10:00:00Z`,
          verdict: isYes ? "y" : "n",
          tags: isYes ? ["crafted", "swiss-grid", "high-contrast"] : ["glossy-commercial"],
        });
      }

      const fixedNow = "2026-05-01T00:00:00Z";
      const snapA = compileProjectSnapshot(store, "studio", { now: fixedNow, writeSnapshot: false });
      const snapB = compileProjectSnapshot(store, "studio", { now: fixedNow, writeSnapshot: false });

      // Determinism: repeated compilation yields byte-identical TASTE.md and SHA-256.
      expect(snapA.markdown).toBe(snapB.markdown);
      expect(snapA.graph.integrity.canonicalSha256).toBe(snapB.graph.integrity.canonicalSha256);
      expect(snapA.markdown).toContain("schemaVersion: 1");
      expect(snapA.markdown).toContain("heldoutAccuracy:");
      expect(snapA.markdown).toContain(`sha256: ${snapA.graph.integrity.canonicalSha256}`);

      // os-theme: valid Base16 & Base24 YAML with 6-hex lowercase strings + WCAG AA pass.
      const theme = synthesizeOsTheme(snapA.graph, snapA.card);
      expect(theme.wcagChecks.passesAa).toBe(true);
      expect(theme.wcagChecks.primaryTextRatio).toBeGreaterThanOrEqual(4.5);
      expect(theme.wcagChecks.chromeBorderRatio).toBeGreaterThanOrEqual(3.0);

      const parsedB16 = Bun.YAML.parse(theme.base16Yaml) as { system: string; palette: Record<string, string> };
      const parsedB24 = Bun.YAML.parse(theme.base24Yaml) as { system: string; palette: Record<string, string> };
      expect(parsedB16.system).toBe("base16");
      expect(Object.keys(parsedB16.palette).length).toBe(16);
      expect(parsedB24.system).toBe("base24");
      expect(Object.keys(parsedB24.palette).length).toBe(24);
      for (const hex of Object.values(parsedB24.palette)) {
        expect(/^[0-9a-f]{6}$/.test(hex)).toBe(true);
      }

      // agent-context: strictly <= 900 tokens.
      const agentCtx = exportLensArtifact(snapA.graph, snapA.card, { lens: "agent-context" });
      expect(agentCtx.metadata.estimatedTokens).toBeLessThanOrEqual(900);

      // ai-art: non-empty negativePromptAntiTaste.
      const aiArt = exportLensArtifact(snapA.graph, snapA.card, { lens: "ai-art" });
      const artJson = JSON.parse(aiArt.files["art-direction.json"]!) as { negativePromptAntiTaste: string[] };
      expect(artJson.negativePromptAntiTaste.length).toBeGreaterThan(0);

      // public-card: valid self-contained SVG fingerprint without scripts or external URLs.
      const pubCard = exportLensArtifact(snapA.graph, snapA.card, { lens: "public-card" });
      const svg = pubCard.files["taste-fingerprint.svg"]!;
      expect(svg.startsWith("<svg ")).toBe(true);
      expect(svg).toContain("</svg>");
      expect(svg).not.toContain("<script");
      expect(svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, "")).not.toMatch(/https?:\/\//i);

      // brand-kit is cleanly reserved for v1.1 (no dead/half-wired output in v1.0).
      expect(() => exportLensArtifact(snapA.graph, snapA.card, { lens: "brand-kit" })).toThrow(/v1\.1/);

      // Diff across snapshots works cleanly.
      const diff = diffTasteSnapshots(snapA.graph, snapB.graph, snapA.card, snapB.card);
      expect(diff.reactionDelta).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
