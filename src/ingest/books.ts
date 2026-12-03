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
import { parseCsvRecords } from "./csv.ts";

export type BooksIngestInput =
  | { readonly kind: "goodreads-csv"; readonly csv: string }
  | { readonly kind: "storygraph-csv"; readonly csv: string };

const BOOK_SIGNAL_HINTS: ReadonlyArray<{
  readonly re: RegExp;
  readonly axis: AxisSignalObservation["axis"];
  readonly dir: number;
  readonly cluster: string;
}> = [
  { re: /\b(?:systems|engineering|cybernetics|architecture|history|economics|nonfiction|non-fiction)\b/i, axis: "structural_density", dir: 0.55, cluster: "systems-nonfiction" },
  { re: /\b(?:philosophy|essays|theology|phenomenology|ethics|reflective|contemplative)\b/i, axis: "temporal_pacing", dir: -0.65, cluster: "philosophical-essays" },
  { re: /\b(?:literary|challenging|ambiguous|experimental|labyrinth|borges|calvino|modernist)\b/i, axis: "ambiguity_tolerance", dir: 0.75, cluster: "literary-complexity" },
  { re: /\b(?:dark|grave|tragic|austere|bleak|somber)\b/i, axis: "playfulness_vs_gravity", dir: -0.65, cluster: "grave-tone" },
  { re: /\b(?:funny|satire|wry|playful|lighthearted|whimsical)\b/i, axis: "playfulness_vs_gravity", dir: 0.65, cluster: "wry-playfulness" },
  { re: /\b(?:fast|fast-paced|thriller|action|kinetic)\b/i, axis: "temporal_pacing", dir: 0.7, cluster: "fast-paced" },
  { re: /\b(?:slow|slow-paced|meditative)\b/i, axis: "temporal_pacing", dir: -0.7, cluster: "slow-contemplative" },
  { re: /\b(?:speculative|sci-fi|science fiction|worldbuilding|cyberpunk)\b/i, axis: "canonical_vs_esoteric", dir: 0.45, cluster: "speculative-worldbuilding" },
];

export const booksModalityAdapter: ModalityAdapter<BooksIngestInput> = {
  id: "books",
  formatName: "goodreads-csv + storygraph-csv",
  canHandle(input: unknown): boolean {
    if (!input || typeof input !== "object") return false;
    const k = (input as Record<string, unknown>).kind;
    return k === "goodreads-csv" || k === "storygraph-csv";
  },
  ingest(input: BooksIngestInput, ctx: IngestContext): NormalizedModalityBatch {
    const now = ctx.now ?? new Date().toISOString();
    const warnings: Record<string, number> = {};
    const items: ItemV2[] = [];
    const reactions: ReactionV2[] = [];
    const evidence: EvidenceRef[] = [];
    const axisSignals: AxisSignalObservation[] = [];

    const affinityClusters = new Map<string, { weight: number; count: number }>();
    const antiClusters = new Map<string, { weight: number; count: number }>();
    const frontierClusters = new Map<string, { weight: number; count: number }>();

    const rows = parseCsvRecords(input.csv);
    let dnfCount = 0;
    let fiveStarCount = 0;
    let seq = 0;

    for (const row of rows) {
      const rawTitle = row.Title ?? row.title ?? "";
      const rawAuthor = row.Author ?? row.Authors ?? row.author ?? "";
      const titleClean = ctx.sanitize.sanitizeText(rawTitle, 180);
      const authorClean = ctx.sanitize.sanitizeText(rawAuthor, 120);
      mergeWarningCounts(warnings, titleClean.warnings);
      mergeWarningCounts(warnings, authorClean.warnings);
      if (!titleClean.text || titleClean.suspicious) continue;

      const rawStatus = (
        row["Read Status"] ??
        row["Exclusive Shelf"] ??
        row.status ??
        ""
      )
        .trim()
        .toLowerCase();

      const rawRatingStr = row["Star Rating"] ?? row["My Rating"] ?? row.rating ?? "";
      const rating = rawRatingStr ? Number(rawRatingStr) : 0;

      const rawTags = [
        row.Bookshelves ?? "",
        row.Moods ?? "",
        row.Pace ?? "",
        row.Tags ?? "",
        row["Owned?"] ? "" : "",
      ]
        .join(",")
        .split(/[,;|]/)
        .map((t) => ctx.sanitize.sanitizeText(t, 48))
        .filter((t) => {
          mergeWarningCounts(warnings, t.warnings);
          return !t.suspicious && t.text.length > 0;
        })
        .map((t) => t.text.toLowerCase());

      const rawReview = row["My Review"] ?? row.Review ?? "";
      const reviewClean = ctx.sanitize.sanitizeText(rawReview, 300);
      mergeWarningCounts(warnings, reviewClean.warnings);

      const isDnf =
        rawStatus === "did-not-finish" ||
        rawStatus === "dnf" ||
        rawStatus === "abandoned" ||
        rawTags.includes("dnf") ||
        rawTags.includes("did-not-finish");
      const isToRead = rawStatus === "to-read" || rawStatus === "want-to-read";

      let valence: "affinity" | "anti-taste" | "frontier";
      let verdict: "y" | "n" | "m" | null;
      let weight: number;

      if (isDnf) {
        dnfCount++;
        valence = "anti-taste";
        verdict = "n";
        weight = 0.9;
      } else if (rating > 0 && rating <= 2.0) {
        valence = "anti-taste";
        verdict = "n";
        weight = 0.8;
      } else if (rating >= 4.0) {
        if (rating >= 4.75) fiveStarCount++;
        valence = "affinity";
        verdict = "y";
        weight = rating >= 4.75 ? 0.95 : 0.75;
      } else if (isToRead || rawStatus === "currently-reading") {
        valence = "frontier";
        verdict = "m";
        weight = 0.4;
      } else if (rating >= 3.0) {
        valence = "frontier";
        verdict = "m";
        weight = 0.45;
      } else {
        continue;
      }

      const id = `book-${sha256Hex(`${titleClean.text}|${authorClean.text}`).slice(0, 12)}`;
      items.push({
        id,
        modality: "text",
        signalDomain: "books",
        source: input.kind,
        projects: [ctx.project],
        title: titleClean.text,
        ...(authorClean.text ? { by: authorClean.text } : {}),
        ...(reviewClean.text && !reviewClean.suspicious ? { text: reviewClean.text } : {}),
        labels: {
          status: isDnf ? "did-not-finish" : rawStatus || "read",
          ...(rating > 0 ? { rating } : {}),
        },
        added_at: now,
      });

      reactions.push({
        id: makeReactionId(`${now}|${ctx.project}|${id}|${seq++}`),
        item_id: id,
        project: ctx.project,
        session: ctx.session ?? "ingest-books",
        ts: now,
        verdict,
        ...(rawReview.trim() ? { note: { text: rawReview.trim().slice(0, 4000), via: "typed" } } : {}),
        tags: [...new Set([...rawTags, ...(isDnf ? ["did-not-finish"] : [])])],
      });

      const ev = makeEvidenceRef({
        modality: "books",
        valence,
        label: isDnf
          ? `Book DNF anti-taste: ${titleClean.text}`
          : `Book (${rating || rawStatus}): ${titleClean.text}`,
        weight,
        tier: "scoped-lens",
        observedAt: now,
      });
      evidence.push(ev);

      const haystack = `${titleClean.text} ${authorClean.text} ${rawTags.join(" ")} ${reviewClean.suspicious ? "" : reviewClean.text}`;
      const mapTarget =
        valence === "anti-taste" ? antiClusters : valence === "frontier" ? frontierClusters : affinityClusters;

      for (const hint of BOOK_SIGNAL_HINTS) {
        if (hint.re.test(haystack)) {
          const cur = mapTarget.get(hint.cluster) ?? { weight: 0, count: 0 };
          cur.weight += weight;
          cur.count += 1;
          mapTarget.set(hint.cluster, cur);
          if (valence !== "frontier") {
            axisSignals.push({
              axis: hint.axis,
              direction: valence === "affinity" ? hint.dir : -hint.dir,
              weight: weight * 0.85,
              modality: "books",
              evidence: ev,
            });
          }
        }
      }
      if (isDnf) {
        const cur = antiClusters.get("abandoned-dnf") ?? { weight: 0, count: 0 };
        cur.weight += 0.9;
        cur.count += 1;
        antiClusters.set("abandoned-dnf", cur);
      }
    }

    const behavioralNotes: string[] = [];
    if (fiveStarCount > 0) behavioralNotes.push(`${fiveStarCount} high-conviction 5-star anchor book(s)`);
    if (dnfCount > 0) behavioralNotes.push(`${dnfCount} explicit DNF/abandoned book(s) captured as hard anti-taste`);

    return {
      modality: "books",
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
