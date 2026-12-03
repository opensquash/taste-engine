import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { makeReactionId, TasteStore } from "../src/ledger/store.ts";

describe("4-primitive append-only ledger and project-scoped lenses", () => {
  test("validates all five JSON Schema Draft 2020-12 files", () => {
    const schemasDir = resolve(import.meta.dir, "..", "schemas");
    const files = [
      "item.v2.json",
      "reaction.v2.json",
      "project.v2.json",
      "taste-card.v1.json",
      "taste-graph.v1.json",
    ];
    for (const file of files) {
      const parsed = JSON.parse(readFileSync(join(schemasDir, file), "utf8")) as Record<string, unknown>;
      expect(parsed.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
      expect(typeof parsed.$id).toBe("string");
      expect(parsed.type).toBe("object");
    }
  });

  test("supports append-only supersedes, excluded rows, project contrast, and rebuildable .f32 I/O", () => {
    const dir = mkdtempSync(join(tmpdir(), "taste-ledger-"));
    try {
      const store = new TasteStore(dir);
      store.ensureDefaultProject("terminal-rice", "Terminal Rice");
      store.ensureDefaultProject("editorial-web", "Editorial Web");

      const item = {
        id: "art-ornate-01",
        modality: "image" as const,
        signalDomain: "art" as const,
        source: "drop",
        projects: ["terminal-rice"],
        title: "Ornate Serif Broadsheet",
        added_at: "2026-02-01T10:00:00Z",
      };
      const firstAdd = store.addItem(item);
      expect(firstAdd.duplicate).toBe(false);

      // Joining a second project appends a supersedes_item row instead of mutating JSONL in place.
      const secondAdd = store.addItem({ ...item, projects: ["editorial-web"] });
      expect(secondAdd.duplicate).toBe(true);
      expect(store.rawItems().length).toBe(2);
      expect(store.catalogue().get(item.id)?.projects).toEqual(["editorial-web", "terminal-rice"]);

      // Same item can be "no" in terminal-rice and "yes" in editorial-web.
      const rTermOld = store.addReaction({
        id: makeReactionId("term-old"),
        item_id: item.id,
        project: "terminal-rice",
        session: "s1",
        ts: "2026-02-01T10:01:00Z",
        verdict: "m",
        note: { text: "Unsure initially", via: "typed" },
        tags: [],
      });
      const rTermNew = store.addReaction({
        id: makeReactionId("term-new"),
        item_id: item.id,
        project: "terminal-rice",
        session: "s1",
        ts: "2026-02-01T10:02:00Z",
        verdict: "n",
        note: { text: "Too ornate for terminal chrome", via: "typed" },
        tags: ["ornate"],
        supersedes: rTermOld.id,
      });
      store.addReaction({
        id: makeReactionId("term-excluded"),
        item_id: item.id,
        project: "terminal-rice",
        session: "probe",
        ts: "2026-02-01T10:03:00Z",
        verdict: "y",
        tags: [],
        excluded: true,
      });
      store.addReaction({
        id: makeReactionId("ed-yes"),
        item_id: item.id,
        project: "editorial-web",
        session: "s1",
        ts: "2026-02-01T10:04:00Z",
        verdict: "y",
        note: { text: "Strong broadsheet typographic rhythm", via: "typed" },
        tags: ["editorial"],
      });

      const termEff = store.effectiveReactions("terminal-rice");
      expect(termEff.length).toBe(1);
      expect(termEff[0]?.id).toBe(rTermNew.id);
      expect(termEff[0]?.verdict).toBe("n");

      const edEff = store.effectiveReactions("editorial-web");
      expect(edEff.length).toBe(1);
      expect(edEff[0]?.verdict).toBe("y");

      // Rebuildable .f32 vector round-trip.
      const vec = new Float32Array([0.25, -0.5, 0.75, 1.0]);
      store.saveVec("local-feature", "local-hash-256", item.id, vec);
      const loaded = store.loadVec("local-feature", "local-hash-256", item.id);
      expect(loaded).not.toBeNull();
      expect(loaded!.length).toBe(4);
      expect(loaded![0]).toBeCloseTo(0.25, 5);
      expect(loaded![1]).toBeCloseTo(-0.5, 5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
