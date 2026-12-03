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
import { readZipEntries } from "../security/zip.ts";
import { makeEvidenceRef, topEntries } from "./adapter.ts";
import { parseCsvRecords } from "./csv.ts";

export interface LetterboxdCsvFiles {
  readonly ratingsCsv?: string;
  readonly diaryCsv?: string;
  readonly watchedCsv?: string;
  readonly reviewsCsv?: string;
  readonly lists?: Readonly<Record<string, string>>;
}

export type MoviesIngestInput =
  | { readonly kind: "letterboxd-zip"; readonly zipBytes: Uint8Array }
  | { readonly kind: "letterboxd-csv"; readonly files: LetterboxdCsvFiles };

const FILM_SIGNAL_HINTS: ReadonlyArray<{
  readonly re: RegExp;
  readonly axis: AxisSignalObservation["axis"];
  readonly dir: number;
  readonly tag: string;
}> = [
  { re: /\b(?:tarkovsky|bresson|ozu|antonioni|malick|slow cinema|contemplative|stalker|solaris)\b/i, axis: "temporal_pacing", dir: -0.85, tag: "contemplative-cinema" },
  { re: /\b(?:noir|chiaroscuro|monochrome|high-contrast|fincher|villeneuve|kubrick|blade runner)\b/i, axis: "contrast_sharpness", dir: 0.75, tag: "high-contrast-cinematography" },
  { re: /\b(?:lynch|kaufman|ambiguous|surreal|mulholland|enigmatic|labyrinth)\b/i, axis: "ambiguity_tolerance", dir: 0.85, tag: "polysemous-narrative" },
  { re: /\b(?:wes anderson|symmetrical|symmetry|pastel)\b/i, axis: "symmetry_vs_tension", dir: -0.75, tag: "symmetrical-framing" },
  { re: /\b(?:handheld|kinetic|safdie|mad max|editing|thriller|fast)\b/i, axis: "temporal_pacing", dir: 0.7, tag: "kinetic-editing" },
  { re: /\b(?:35mm|analog|celluloid|grain|practical effects)\b/i, axis: "craft_vs_gloss", dir: -0.2, tag: "celluloid-craft" },
  { re: /\b(?:cgi slop|plastic blockbuster|generic superhero|algorithmic)\b/i, axis: "craft_vs_gloss", dir: 0.85, tag: "glossy-blockbuster" },
];

function decodeLetterboxdZip(zipBytes: Uint8Array): LetterboxdCsvFiles {
  const entries = readZipEntries(zipBytes);
  const dec = new TextDecoder("utf-8");
  let ratingsCsv: string | undefined;
  let diaryCsv: string | undefined;
  let watchedCsv: string | undefined;
  let reviewsCsv: string | undefined;
  const lists: Record<string, string> = {};

  for (const [name, data] of entries) {
    const lower = name.toLowerCase();
    if (lower === "ratings.csv" || lower.endsWith("/ratings.csv")) ratingsCsv = dec.decode(data);
    else if (lower === "diary.csv" || lower.endsWith("/diary.csv")) diaryCsv = dec.decode(data);
    else if (lower === "watched.csv" || lower.endsWith("/watched.csv")) watchedCsv = dec.decode(data);
    else if (lower === "reviews.csv" || lower.endsWith("/reviews.csv")) reviewsCsv = dec.decode(data);
    else if (lower.includes("lists/") && lower.endsWith(".csv")) lists[name] = dec.decode(data);
  }
  return { ratingsCsv, diaryCsv, watchedCsv, reviewsCsv, lists };
}

export const moviesModalityAdapter: ModalityAdapter<MoviesIngestInput> = {
  id: "movies",
  formatName: "letterboxd-zip + letterboxd-csv",
  canHandle(input: unknown): boolean {
    if (!input || typeof input !== "object") return false;
    const k = (input as Record<string, unknown>).kind;
    return k === "letterboxd-zip" || k === "letterboxd-csv";
  },
  ingest(input: MoviesIngestInput, ctx: IngestContext): NormalizedModalityBatch {
    const now = ctx.now ?? new Date().toISOString();
    const warnings: Record<string, number> = {};
    const files = input.kind === "letterboxd-zip" ? decodeLetterboxdZip(input.zipBytes) : input.files;

    interface FilmState {
      readonly name: string;
      readonly year: string;
      rating: number | null;
      rewatches: number;
      review: string;
      tags: string[];
      lastDate: string;
    }

    const films = new Map<string, FilmState>();
    const filmKey = (name: string, year: string) => `${name.toLowerCase()}|${year}`;
    const ensureFilm = (rawName: string, rawYear: string): FilmState | null => {
      const cleanName = ctx.sanitize.sanitizeText(rawName, 160);
      mergeWarningCounts(warnings, cleanName.warnings);
      if (!cleanName.text || cleanName.suspicious) return null;
      const year = rawYear.replace(/[^0-9]/g, "").slice(0, 4);
      const key = filmKey(cleanName.text, year);
      const existing = films.get(key);
      if (existing) return existing;
      const created: FilmState = {
        name: cleanName.text,
        year,
        rating: null,
        rewatches: 0,
        review: "",
        tags: [],
        lastDate: now,
      };
      films.set(key, created);
      return created;
    };

    for (const r of parseCsvRecords(files.watchedCsv ?? "")) {
      ensureFilm(r.Name ?? "", r.Year ?? "");
    }
    for (const r of parseCsvRecords(files.ratingsCsv ?? "")) {
      const f = ensureFilm(r.Name ?? "", r.Year ?? "");
      if (!f) continue;
      const val = Number(r.Rating ?? "");
      if (Number.isFinite(val) && val > 0) f.rating = val;
      if (r.Date) f.lastDate = `${r.Date}T00:00:00Z`;
    }
    for (const r of parseCsvRecords(files.diaryCsv ?? "")) {
      const f = ensureFilm(r.Name ?? "", r.Year ?? "");
      if (!f) continue;
      if ((r.Rewatch ?? "").trim().toLowerCase() === "yes") f.rewatches += 1;
      const val = Number(r.Rating ?? "");
      if (Number.isFinite(val) && val > 0) f.rating = val;
      if (r.Tags) {
        for (const t of r.Tags.split(",")) {
          const cleanTag = ctx.sanitize.sanitizeText(t, 48);
          mergeWarningCounts(warnings, cleanTag.warnings);
          if (!cleanTag.suspicious && cleanTag.text) f.tags.push(cleanTag.text.toLowerCase());
        }
      }
      if (r["Watched Date"] || r.Date) {
        f.lastDate = `${(r["Watched Date"] || r.Date)!}T00:00:00Z`;
      }
    }
    for (const r of parseCsvRecords(files.reviewsCsv ?? "")) {
      const f = ensureFilm(r.Name ?? "", r.Year ?? "");
      if (!f) continue;
      const revClean = ctx.sanitize.sanitizeText(r.Review ?? "", 320);
      mergeWarningCounts(warnings, revClean.warnings);
      if (r.Review?.trim()) f.review = r.Review.trim();
      const val = Number(r.Rating ?? "");
      if (Number.isFinite(val) && val > 0 && f.rating === null) f.rating = val;
    }

    // Per-user rating-curve calibration (mean + stddev -> z-score so tough graders are read accurately)
    const rated = [...films.values()].filter((f) => f.rating !== null).map((f) => f.rating!);
    const meanRating = rated.length > 0 ? rated.reduce((a, b) => a + b, 0) / rated.length : 3.5;
    const variance =
      rated.length > 1
        ? rated.reduce((acc, x) => acc + (x - meanRating) ** 2, 0) / rated.length
        : 0.64;
    const stdRating = Math.max(0.4, Math.sqrt(variance));

    const items: ItemV2[] = [];
    const reactions: ReactionV2[] = [];
    const evidence: EvidenceRef[] = [];
    const axisSignals: AxisSignalObservation[] = [];
    const affinityClusters = new Map<string, { weight: number; count: number }>();
    const antiClusters = new Map<string, { weight: number; count: number }>();
    const frontierClusters = new Map<string, { weight: number; count: number }>();

    let rewatchTotal = 0;
    let seq = 0;

    for (const f of [...films.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      const z = f.rating !== null ? (f.rating - meanRating) / stdRating : 0;
      const isRewatched = f.rewatches > 0;
      if (isRewatched) rewatchTotal += f.rewatches;

      let valence: "affinity" | "anti-taste" | "frontier";
      let verdict: "y" | "n" | "m";
      let weight: number;

      if (f.rating !== null && (f.rating <= 1.5 || z <= -1.1)) {
        valence = "anti-taste";
        verdict = "n";
        weight = 0.85;
      } else if (isRewatched || (f.rating !== null && (f.rating >= 4.0 || z >= 0.65))) {
        valence = "affinity";
        verdict = "y";
        const baseW = f.rating !== null ? Math.min(1, 0.55 + Math.max(0, z) * 0.25) : 0.7;
        weight = Math.min(1, isRewatched ? baseW * 1.45 : baseW);
      } else {
        valence = "frontier";
        verdict = "m";
        weight = 0.4;
      }

      const id = `film-${sha256Hex(`${f.name}|${f.year}`).slice(0, 12)}`;
      const reviewSanitized = ctx.sanitize.sanitizeText(f.review, 300);
      const uniqueTags = [...new Set([...f.tags, ...(isRewatched ? ["rewatch"] : [])])];

      items.push({
        id,
        modality: "video",
        signalDomain: "movies",
        source: input.kind,
        projects: [ctx.project],
        title: f.year ? `${f.name} (${f.year})` : f.name,
        ...(reviewSanitized.text && !reviewSanitized.suspicious ? { text: reviewSanitized.text } : {}),
        labels: {
          ...(f.rating !== null ? { rating: f.rating, zScore: +z.toFixed(2) } : {}),
          rewatches: f.rewatches,
        },
        added_at: f.lastDate,
      });

      reactions.push({
        id: makeReactionId(`${f.lastDate}|${ctx.project}|${id}|${seq++}`),
        item_id: id,
        project: ctx.project,
        session: ctx.session ?? "ingest-movies",
        ts: f.lastDate,
        verdict,
        ...(f.review ? { note: { text: f.review.slice(0, 4000), via: "typed" } } : {}),
        tags: uniqueTags,
      });

      const ev = makeEvidenceRef({
        modality: "movies",
        valence,
        label: isRewatched
          ? `Rewatched film (${f.rewatches}x, ${f.rating ?? "?"}★): ${f.name}`
          : `Film (${f.rating ?? "unrated"}★, z=${z.toFixed(1)}): ${f.name}`,
        weight,
        tier: "scoped-lens",
        observedAt: f.lastDate,
      });
      evidence.push(ev);

      const haystack = `${f.name} ${uniqueTags.join(" ")} ${reviewSanitized.suspicious ? "" : reviewSanitized.text}`;
      const targetMap =
        valence === "anti-taste" ? antiClusters : valence === "frontier" ? frontierClusters : affinityClusters;

      for (const hint of FILM_SIGNAL_HINTS) {
        if (hint.re.test(haystack)) {
          const cur = targetMap.get(hint.tag) ?? { weight: 0, count: 0 };
          cur.weight += isRewatched ? weight * 1.4 : weight;
          cur.count += 1;
          targetMap.set(hint.tag, cur);
          if (valence !== "frontier") {
            axisSignals.push({
              axis: hint.axis,
              direction: valence === "affinity" ? hint.dir : -hint.dir,
              weight,
              modality: "movies",
              evidence: ev,
            });
          }
        }
      }
      if (isRewatched) {
        const cur = affinityClusters.get("high-conviction-rewatches") ?? { weight: 0, count: 0 };
        cur.weight += 0.9;
        cur.count += 1;
        affinityClusters.set("high-conviction-rewatches", cur);
      }
    }

    const behavioralNotes: string[] = [];
    if (rated.length > 0) {
      const graderStyle = meanRating <= 3.1 ? "tough grader" : meanRating >= 3.9 ? "generous grader" : "balanced grader";
      behavioralNotes.push(
        `Rating curve calibrated: mean=${meanRating.toFixed(2)}★, sd=${stdRating.toFixed(2)} (${graderStyle})`,
      );
    }
    if (rewatchTotal > 0) {
      behavioralNotes.push(`${rewatchTotal} rewatch event(s) anchored as highest-conviction cinema taste`);
    }

    return {
      modality: "movies",
      formatName: input.kind,
      items,
      reactions,
      signature: {
        topClusters: topEntries(affinityClusters, 10),
        antiClusters: topEntries(antiClusters, 8),
        frontierClusters: topEntries(frontierClusters, 6).map(({ name, weight }) => ({ name, weight })),
        behavioralNotes,
      },
      axisSignals,
      evidence,
      warnings,
    };
  },
};
