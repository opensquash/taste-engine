import { makeReactionId, sha256Hex } from "../ledger/store.ts";
import type {
  AxisSignalObservation,
  EvidenceRef,
  IngestContext,
  ItemV2,
  ModalityAdapter,
  NormalizedModalityBatch,
  ReactionV2,
} from "../schema/types.ts";
import { mergeWarningCounts } from "../security/sanitize.ts";
import { makeEvidenceRef, topEntries } from "./adapter.ts";

export interface ArtBoardEntry {
  readonly title: string;
  readonly artist?: string;
  readonly movement?: string;
  readonly material?: string;
  readonly lighting?: string;
  readonly polarity?: "affinity" | "anti-taste" | "frontier";
  readonly notes?: string;
}

export type ArtIngestInput =
  | { readonly kind: "art-board-yaml"; readonly yaml: string }
  | { readonly kind: "art-board-json"; readonly entries: readonly ArtBoardEntry[] };

const ART_CANON_AXES: ReadonlyArray<{
  readonly re: RegExp;
  readonly axis: AxisSignalObservation["axis"];
  readonly dir: number;
  readonly polishBin?: "raw" | "crafted" | "glossy";
}> = [
  { re: /\b(?:brutalism|brutalist|tadao ando|concrete|monolithic|minimalism)\b/i, axis: "ornament_vs_restraint", dir: -0.8, polishBin: "crafted" },
  { re: /\b(?:bauhaus|swiss|international typographic|dieter rams|braun|constructivism)\b/i, axis: "structural_density", dir: 0.45, polishBin: "crafted" },
  { re: /\b(?:baroque|rococo|art nouveau|maximalism|gothic)\b/i, axis: "ornament_vs_restraint", dir: 0.85 },
  { re: /\b(?:chiaroscuro|caravaggio|noir|high-contrast|silver gelatin|monochrome)\b/i, axis: "contrast_sharpness", dir: 0.85 },
  { re: /\b(?:impressionism|pastel|diffused|soft light|watercolor)\b/i, axis: "contrast_sharpness", dir: -0.7 },
  { re: /\b(?:wabi-sabi|woodblock|ukiyo-e|risograph|letterpress|ink|stone|linen|ceramic)\b/i, axis: "craft_vs_gloss", dir: -0.15, polishBin: "crafted" },
  { re: /\b(?:de stijl|mondrian|asymmetric|deconstructivism|diagonal)\b/i, axis: "symmetry_vs_tension", dir: 0.75 },
  { re: /\b(?:classical|neoclassical|palladian|symmetrical)\b/i, axis: "symmetry_vs_tension", dir: -0.75 },
  { re: /\b(?:glossy 3d|corporate vector|stock illustration|plastic render)\b/i, axis: "craft_vs_gloss", dir: 0.85, polishBin: "glossy" },
];

export const artModalityAdapter: ModalityAdapter<ArtIngestInput> = {
  id: "art",
  formatName: "art-board-yaml + art-board-json",
  canHandle(input: unknown): boolean {
    if (!input || typeof input !== "object") return false;
    const k = (input as Record<string, unknown>).kind;
    return k === "art-board-yaml" || k === "art-board-json";
  },
  ingest(input: ArtIngestInput, ctx: IngestContext): NormalizedModalityBatch {
    const now = ctx.now ?? new Date().toISOString();
    const warnings: Record<string, number> = {};
    const items: ItemV2[] = [];
    const reactions: ReactionV2[] = [];
    const evidence: EvidenceRef[] = [];
    const axisSignals: AxisSignalObservation[] = [];

    let entries: readonly ArtBoardEntry[];
    if (input.kind === "art-board-yaml") {
      const parsed = Bun.YAML.parse(input.yaml) as { entries?: ArtBoardEntry[] } | ArtBoardEntry[];
      entries = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.entries) ? parsed.entries : [];
    } else {
      entries = input.entries;
    }

    const affinityClusters = new Map<string, { weight: number; count: number }>();
    const antiClusters = new Map<string, { weight: number; count: number }>();
    const frontierClusters = new Map<string, { weight: number; count: number }>();
    let seq = 0;

    for (const raw of entries) {
      const titleClean = ctx.sanitize.sanitizeText(raw.title ?? "", 160);
      const artistClean = ctx.sanitize.sanitizeText(raw.artist ?? "", 120);
      const moveClean = ctx.sanitize.sanitizeText(raw.movement ?? "", 80);
      const matClean = ctx.sanitize.sanitizeText(raw.material ?? "", 80);
      const lightClean = ctx.sanitize.sanitizeText(raw.lighting ?? "", 80);
      const noteClean = ctx.sanitize.sanitizeText(raw.notes ?? "", 300);

      for (const res of [titleClean, artistClean, moveClean, matClean, lightClean, noteClean]) {
        mergeWarningCounts(warnings, res.warnings);
      }
      if (!titleClean.text || titleClean.suspicious) continue;

      const valence = raw.polarity ?? "affinity";
      const verdict: "y" | "n" | "m" = valence === "anti-taste" ? "n" : valence === "frontier" ? "m" : "y";
      const id = `art-${sha256Hex(`${titleClean.text}|${artistClean.text}|${moveClean.text}`).slice(0, 12)}`;

      const haystack = `${titleClean.text} ${artistClean.text} ${moveClean.text} ${matClean.text} ${lightClean.text} ${noteClean.text}`;
      let polishBin: "raw" | "crafted" | "glossy" | undefined;
      for (const hint of ART_CANON_AXES) {
        if (hint.re.test(haystack) && hint.polishBin) {
          polishBin = hint.polishBin;
          break;
        }
      }

      const tags = [moveClean.text, matClean.text, lightClean.text]
        .map((s) => s.toLowerCase())
        .filter(Boolean);

      items.push({
        id,
        modality: "image",
        signalDomain: "art",
        source: input.kind,
        projects: [ctx.project],
        title: titleClean.text,
        ...(artistClean.text ? { by: artistClean.text } : {}),
        ...(noteClean.text && !noteClean.suspicious ? { caption: noteClean.text } : {}),
        labels: {
          ...(moveClean.text ? { movement: moveClean.text.toLowerCase() } : {}),
          ...(matClean.text ? { material: matClean.text.toLowerCase() } : {}),
          ...(polishBin ? { polish: polishBin } : {}),
        },
        added_at: now,
      });

      reactions.push({
        id: makeReactionId(`${now}|${ctx.project}|${id}|${seq++}`),
        item_id: id,
        project: ctx.project,
        session: ctx.session ?? "ingest-art",
        ts: now,
        verdict,
        ...(noteClean.text ? { note: { text: raw.notes ?? noteClean.text, via: "typed" } } : {}),
        tags,
      });

      const targetMap =
        valence === "anti-taste" ? antiClusters : valence === "frontier" ? frontierClusters : affinityClusters;
      for (const label of [moveClean.text, matClean.text, lightClean.text].filter(Boolean)) {
        const cur = targetMap.get(label) ?? { weight: 0, count: 0 };
        cur.weight += 0.75;
        cur.count += 1;
        targetMap.set(label, cur);
      }

      const ev = makeEvidenceRef({
        modality: "art",
        valence,
        label: `Art reference: ${moveClean.text || matClean.text || titleClean.text}`,
        weight: valence === "frontier" ? 0.45 : 0.8,
        tier: "public-card",
        observedAt: now,
      });
      evidence.push(ev);

      if (valence !== "frontier") {
        const mult = valence === "affinity" ? 1 : -1;
        for (const hint of ART_CANON_AXES) {
          if (hint.re.test(haystack)) {
            axisSignals.push({
              axis: hint.axis,
              direction: hint.dir * mult,
              weight: 0.75,
              modality: "art",
              evidence: ev,
            });
          }
        }
      }
    }

    return {
      modality: "art",
      formatName: input.kind,
      items,
      reactions,
      signature: {
        topClusters: topEntries(affinityClusters, 10),
        antiClusters: topEntries(antiClusters, 8),
        frontierClusters: topEntries(frontierClusters, 6).map(({ name, weight }) => ({ name, weight })),
        behavioralNotes:
          items.length > 0 ? [`Ingested ${items.length} curated art/architecture/material reference(s)`] : [],
      },
      axisSignals,
      evidence,
      warnings,
    };
  },
};
