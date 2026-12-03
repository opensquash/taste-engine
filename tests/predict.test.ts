import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateHoldout, labelledReactions } from "../src/engine/predict.ts";
import { makeReactionId, TasteStore } from "../src/ledger/store.ts";

describe("empirical chronological 80/20 held-out predictive validation", () => {
  test("zero-GPU LocalFeatureVectorizer beats majority baseline and reports byModality", () => {
    const dir = mkdtempSync(join(tmpdir(), "taste-predict-"));
    try {
      const store = new TasteStore(dir);
      store.ensureDefaultProject("design", "Design");

      for (let i = 0; i < 40; i++) {
        const isYes = i % 2 === 0;
        const ts = `2026-03-${String(1 + Math.floor(i / 2)).padStart(2, "0")}T${String(10 + (i % 10)).padStart(2, "0")}:00:00Z`;
        const id = `it-${String(i).padStart(2, "0")}`;
        const domain = i % 3 === 0 ? "music" : "art";
        store.addItem({
          id,
          modality: domain === "music" ? "audio" : "image",
          signalDomain: domain,
          source: "quiet-room",
          projects: ["design"],
          title: isYes ? `Crafted Brutalist Swiss Grid ${i}` : `Glossy Plastic SaaS Gradient ${i}`,
          caption: isYes ? "monochrome concrete hairline grain" : "pastel rounded corporate stock blob",
          labels: { polish: isYes ? "crafted" : "glossy-commercial" },
          added_at: ts,
        });
        store.addReaction({
          id: makeReactionId(`pred|${i}`),
          item_id: id,
          project: "design",
          session: "eval-test",
          ts,
          verdict: isYes ? "y" : "n",
          tags: isYes ? ["crafted", "swiss-grid"] : ["glossy-commercial"],
        });
      }

      // Add maybe, unrated, and excluded rows that MUST be excluded from binary evaluation.
      store.addItem({
        id: "it-maybe",
        modality: "image",
        signalDomain: "art",
        source: "quiet-room",
        projects: ["design"],
        title: "Ambiguous specimen",
        added_at: "2026-04-01T00:00:00Z",
      });
      store.addReaction({
        id: makeReactionId("pred|maybe"),
        item_id: "it-maybe",
        project: "design",
        session: "eval-test",
        ts: "2026-04-01T00:00:00Z",
        verdict: "m",
        tags: [],
      });
      store.addReaction({
        id: makeReactionId("pred|excluded"),
        item_id: "it-00",
        project: "design",
        session: "probe",
        ts: "2026-04-02T00:00:00Z",
        verdict: "n",
        tags: [],
        excluded: true,
      });

      expect(labelledReactions(store, "design").length).toBe(40);

      const res = evaluateHoldout(store, "design");
      expect(res.ok).toBe(true);
      expect(res.nLabelled).toBe(40);
      expect(res.nTrain).toBe(32);
      expect(res.nTest).toBe(8);
      expect(res.accuracy).toBeDefined();
      expect(res.accuracy!.knn7).toBeGreaterThan(res.accuracy!.majorityBaseline);
      expect(res.accuracy!.centroid).toBeGreaterThan(res.accuracy!.majorityBaseline);
      expect(res.accuracy!.liftOverChance).toBeGreaterThan(0.25);
      expect(res.byModality).toBeDefined();
      expect(Object.keys(res.byModality!).length).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails cleanly with structured ok=false below minLabelled threshold", () => {
    const dir = mkdtempSync(join(tmpdir(), "taste-predict-cold-"));
    try {
      const store = new TasteStore(dir);
      store.ensureDefaultProject("cold", "Cold");
      const res = evaluateHoldout(store, "cold");
      expect(res.ok).toBe(false);
      expect(res.nLabelled).toBe(0);
      expect(res.reason).toContain("minimum required");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
