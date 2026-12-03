import { sha256Hex, type TasteStore } from "../ledger/store.ts";
import type {
  AxisBin,
  BinnedAxisSpec,
  HoldoutEvalResult,
  ItemV2,
  MinerClaim,
  ReactionV2,
  TagRowV2,
  TasteCardV1,
  VectorPrototypeSpec,
} from "../schema/types.ts";
import { assertValidProjectSlug } from "../schema/validate.ts";
import { evaluateHoldout } from "./predict.ts";
import {
  cosine,
  deterministicKMeans,
  ensureLocalVectors,
  f32Buffer,
  LOCAL_VECTOR_MODEL,
  LOCAL_VECTOR_SPACE,
  meanVector,
  tokenizeFeatures,
} from "./vectorize.ts";

/**
 * Deterministic pre-write citation & cold-start verifier gate.
 * Rejects any snapshot violating:
 * - cold (<30 binary verdicts) MUST have 0 claims
 * - every claim MUST cite >= 3 unique valid non-excluded reaction IDs in the project
 * - every claim with n < 15 MUST have status === "hypothesis"
 */
export function verifySnapshotCitations(
  card: Pick<TasteCardV1, "project" | "kind" | "claims">,
  projectReactions: readonly ReactionV2[],
): void {
  const validIds = new Set(
    projectReactions
      .filter((r) => r.project === card.project && !r.excluded && typeof r.id === "string")
      .map((r) => r.id),
  );
  if (card.kind === "cold" && card.claims.length > 0) {
    throw new Error(`Cold snapshot for "${card.project}" must contain 0 claims (found ${card.claims.length})`);
  }
  for (const claim of card.claims) {
    const uniqueEv = new Set(claim.evidence);
    if (uniqueEv.size < 3) {
      throw new Error(`Claim "${claim.id}" requires >= 3 unique evidence reaction IDs (found ${uniqueEv.size})`);
    }
    for (const rid of claim.evidence) {
      if (!validIds.has(rid)) {
        throw new Error(`Claim "${claim.id}" cites unknown or excluded reaction ID "${rid}"`);
      }
    }
    for (const rid of claim.counter_evidence) {
      if (!validIds.has(rid)) {
        throw new Error(`Claim "${claim.id}" cites unknown counter_evidence ID "${rid}"`);
      }
    }
    if (claim.n < 15 && claim.status !== "hypothesis") {
      throw new Error(`Claim "${claim.id}" has n=${claim.n} (< 15) and must have status "hypothesis"`);
    }
  }
}

const ORDERED_POLISH_BINS = ["raw", "crafted", "glossy-commercial", "glossy"] as const;
const ORDERED_NUM_BINS = ["low", "mid", "high"] as const;

function detectNonMonotonic(bins: readonly AxisBin[]): boolean {
  if (bins.length < 3) return false;
  const byRange = new Map(bins.map((b) => [b.range.toLowerCase(), b]));

  const polishSeq = [
    byRange.get("raw"),
    byRange.get("crafted"),
    byRange.get("glossy-commercial") ?? byRange.get("glossy"),
  ].filter((x): x is AxisBin => Boolean(x));
  if (polishSeq.length === 3) {
    const [a, b, c] = polishSeq as [AxisBin, AxisBin, AxisBin];
    if ((b.yes_rate > a.yes_rate + 0.1 && b.yes_rate > c.yes_rate + 0.1) ||
        (b.yes_rate < a.yes_rate - 0.1 && b.yes_rate < c.yes_rate - 0.1)) {
      return true;
    }
  }

  const numSeq = ORDERED_NUM_BINS.map((k) => byRange.get(k)).filter((x): x is AxisBin => Boolean(x));
  if (numSeq.length === 3) {
    const [a, b, c] = numSeq as [AxisBin, AxisBin, AxisBin];
    if ((b.yes_rate > a.yes_rate + 0.1 && b.yes_rate > c.yes_rate + 0.1) ||
        (b.yes_rate < a.yes_rate - 0.1 && b.yes_rate < c.yes_rate - 0.1)) {
      return true;
    }
  }
  return false;
}

function buildBinnedAxes(realReactions: readonly ReactionV2[], itemsById: ReadonlyMap<string, ItemV2>): BinnedAxisSpec[] {
  const axisMap = new Map<string, Map<string, { n: number; yes: number }>>();
  for (const r of realReactions) {
    const labels = itemsById.get(r.item_id)?.labels;
    if (!labels) continue;
    for (const [key, rawVal] of Object.entries(labels)) {
      if (rawVal === undefined || rawVal === null || rawVal === "") continue;
      const binKey =
        typeof rawVal === "number"
          ? rawVal < 0.34
            ? "low"
            : rawVal < 0.67
              ? "mid"
              : "high"
          : String(rawVal);
      const bins = axisMap.get(key) ?? new Map<string, { n: number; yes: number }>();
      const cur = bins.get(binKey) ?? { n: 0, yes: 0 };
      cur.n++;
      if (r.verdict === "y") cur.yes++;
      bins.set(binKey, cur);
      axisMap.set(key, bins);
    }
  }

  const axes: BinnedAxisSpec[] = [];
  for (const [name, binCounts] of [...axisMap.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const orderRank = (range: string): number => {
      const idxP = ORDERED_POLISH_BINS.indexOf(range.toLowerCase() as (typeof ORDERED_POLISH_BINS)[number]);
      if (idxP >= 0) return idxP;
      const idxN = ORDERED_NUM_BINS.indexOf(range.toLowerCase() as (typeof ORDERED_NUM_BINS)[number]);
      if (idxN >= 0) return idxN;
      return 100;
    };
    const bins: AxisBin[] = [...binCounts.entries()]
      .sort((a, b) => orderRank(a[0]) - orderRank(b[0]) || b[1].n - a[1].n || a[0].localeCompare(b[0]))
      .map(([range, c]) => ({
        range,
        n: c.n,
        yes_rate: +(c.yes / c.n).toFixed(3),
      }));
    axes.push({
      name,
      nonMonotonic: detectNonMonotonic(bins),
      bins,
    });
  }
  return axes;
}

function buildVocabulary(
  realReactions: readonly ReactionV2[],
  suspiciousIds: ReadonlySet<string>,
): { readonly yes: readonly string[]; readonly no: readonly string[] } {
  const counts = new Map<string, { yes: number; no: number }>();
  for (const r of realReactions) {
    if (suspiciousIds.has(r.id)) continue;
    const text = r.note?.text?.trim();
    if (!text) continue;
    const uniqueWords = new Set(tokenizeFeatures(text).filter((w) => w.length >= 3 && !/^\d+$/.test(w)));
    for (const w of uniqueWords) {
      const cur = counts.get(w) ?? { yes: 0, no: 0 };
      if (r.verdict === "y") cur.yes++;
      else cur.no++;
      counts.set(w, cur);
    }
  }
  const yes = [...counts.entries()]
    .filter(([, c]) => c.yes >= 2 && c.yes > c.no)
    .sort((a, b) => b[1].yes - b[1].no - (a[1].yes - a[1].no) || b[1].yes - a[1].yes || a[0].localeCompare(b[0]))
    .slice(0, 15)
    .map(([w]) => w);
  const no = [...counts.entries()]
    .filter(([, c]) => c.no >= 2 && c.no > c.yes)
    .sort((a, b) => b[1].no - b[1].yes - (a[1].no - a[1].yes) || b[1].no - a[1].no || a[0].localeCompare(b[0]))
    .slice(0, 15)
    .map(([w]) => w);
  return { yes, no };
}

function extractClaims(
  realReactions: readonly ReactionV2[],
  itemsById: ReadonlyMap<string, ItemV2>,
  tagsByReaction: ReadonlyMap<string, readonly string[]>,
  suspiciousIds: ReadonlySet<string>,
): MinerClaim[] {
  type Bucket = { kind: string; key: string; label: string; yesIds: string[]; noIds: string[] };
  const buckets = new Map<string, Bucket>();
  const add = (kind: string, key: string, label: string, r: ReactionV2) => {
    const id = `${kind}:${key}`;
    const b = buckets.get(id) ?? { kind, key, label, yesIds: [], noIds: [] };
    if (r.verdict === "y") b.yesIds.push(r.id);
    else b.noIds.push(r.id);
    buckets.set(id, b);
  };

  for (const r of realReactions) {
    const item = itemsById.get(r.item_id);
    for (const tag of tagsByReaction.get(r.id) ?? []) {
      add("tag", tag, `items tagged "${tag}"`, r);
    }
    if (item?.signalDomain) {
      add("domain", item.signalDomain, `${item.signalDomain} items`, r);
    }
    if (item?.labels) {
      for (const [k, rawVal] of Object.entries(item.labels)) {
        if (rawVal === null || rawVal === undefined || rawVal === "") continue;
        const val =
          typeof rawVal === "number"
            ? rawVal < 0.34
              ? "low"
              : rawVal < 0.67
                ? "mid"
                : "high"
            : String(rawVal);
        add("axis", `${k}=${val}`, `${k} = ${val}`, r);
      }
    }
    if (!suspiciousIds.has(r.id) && r.note?.text) {
      const words = new Set(tokenizeFeatures(r.note.text).filter((w) => w.length >= 4 && !/^\d+$/.test(w)));
      for (const w of words) {
        add("vocab", w, `notes mentioning "${w}"`, r);
      }
    }
  }

  const claims: MinerClaim[] = [];
  for (const b of buckets.values()) {
    const yesUnique = [...new Set(b.yesIds)];
    const noUnique = [...new Set(b.noIds)];
    const n = yesUnique.length + noUnique.length;
    if (n < 3) continue;
    const yesRate = yesUnique.length / n;
    const isPositive = yesRate >= 0.65;
    const isNegative = yesRate <= 0.35;
    if (!isPositive && !isNegative) continue;
    const evidence = isPositive ? yesUnique : noUnique;
    const counter = isPositive ? noUnique : yesUnique;
    if (evidence.length < 3) continue;
    const strength = +(isPositive ? yesRate : 1 - yesRate).toFixed(3);
    const pct = Math.round(strength * 100);
    const slug = `${b.kind}-${b.key}`.replace(/[^a-z0-9-]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
    claims.push({
      id: `cl-${slug}`,
      text: `${b.label} ${isPositive ? "liked" : "rejected"} ${pct}% (n=${n})`,
      evidence,
      counter_evidence: counter,
      n,
      strength,
      status: n < 15 ? "hypothesis" : "finding",
    });
  }

  return claims
    .sort((a, b) => b.n * b.strength - a.n * a.strength || a.id.localeCompare(b.id))
    .slice(0, 25);
}

function buildOpenQuestions(
  projectReactions: readonly ReactionV2[],
  realReactions: readonly ReactionV2[],
  tagsByReaction: ReadonlyMap<string, readonly string[]>,
  axes: readonly BinnedAxisSpec[],
): string[] {
  const questions: string[] = [];
  const maybeItems = [...new Set(projectReactions.filter((r) => r.verdict === "m").map((r) => r.item_id))];
  if (maybeItems.length > 0) {
    questions.push(
      `${maybeItems.length} unresolved maybe verdict(s) remain (e.g. ${maybeItems.slice(0, 3).join(", ")})`,
    );
  }
  for (const ax of axes) {
    if (ax.nonMonotonic) {
      const summary = ax.bins.map((b) => `${b.range}:${Math.round(b.yes_rate * 100)}%`).join(" / ");
      questions.push(`Non-monotonic preference curve detected on "${ax.name}" (${summary})`);
    }
  }
  const tagCounts = new Map<string, { y: number; n: number }>();
  for (const r of realReactions) {
    for (const tag of tagsByReaction.get(r.id) ?? []) {
      const c = tagCounts.get(tag) ?? { y: 0, n: 0 };
      if (r.verdict === "y") c.y++;
      else c.n++;
      tagCounts.set(tag, c);
    }
  }
  for (const [tag, c] of [...tagCounts.entries()].sort((a, b) => b[1].y + b[1].n - (a[1].y + a[1].n))) {
    const n = c.y + c.n;
    const rate = c.y / n;
    if (n >= 4 && rate >= 0.4 && rate <= 0.6) {
      questions.push(`Split preference on tag "${tag}" (${c.y} yes / ${c.n} no, n=${n})`);
    }
  }
  return questions.slice(0, 8);
}

function pickExemplars(
  realReactions: readonly ReactionV2[],
  verdict: "y" | "n",
  centroid: Float32Array | null,
  vecsByItem: ReadonlyMap<string, Float32Array>,
): string[] {
  const seen = new Set<string>();
  const candidates = [...realReactions]
    .filter((r) => r.verdict === verdict)
    .sort((a, b) => b.ts.localeCompare(a.ts) || a.item_id.localeCompare(b.item_id))
    .filter((r) => {
      if (seen.has(r.item_id)) return false;
      seen.add(r.item_id);
      return true;
    });
  if (centroid) {
    return candidates
      .map((r) => ({ id: r.item_id, v: vecsByItem.get(r.item_id), ts: r.ts }))
      .sort((a, b) => {
        const sa = a.v ? cosine(a.v, centroid) : -1;
        const sb = b.v ? cosine(b.v, centroid) : -1;
        return sb - sa || b.ts.localeCompare(a.ts) || a.id.localeCompare(b.id);
      })
      .slice(0, 12)
      .map((x) => x.id);
  }
  return candidates.slice(0, 12).map((r) => r.item_id);
}

export interface MineResult {
  readonly card: TasteCardV1;
  readonly evalResult: HoldoutEvalResult;
  readonly stagedVectorFiles: ReadonlyMap<string, Buffer>;
  readonly centroidCosineShift?: number;
}

export function mineProjectCard(
  store: TasteStore,
  projectId: string,
  opts: {
    readonly now?: string;
    readonly space?: "local-feature" | "text" | "image" | "audio";
    readonly model?: string;
  } = {},
): MineResult {
  assertValidProjectSlug(projectId);
  if (!store.hasProject(projectId)) {
    throw new Error(`Unknown project: ${projectId}`);
  }

  const space = opts.space ?? LOCAL_VECTOR_SPACE;
  const model = opts.model ?? LOCAL_VECTOR_MODEL;
  if (space === LOCAL_VECTOR_SPACE && model === LOCAL_VECTOR_MODEL) {
    ensureLocalVectors(store, projectId);
  }

  const projectReactions = store.effectiveReactions(projectId);
  const realReactions = projectReactions.filter((r) => r.verdict === "y" || r.verdict === "n");
  const itemsById = store.catalogue();
  const uniqueItems = new Set([
    ...store.itemsForProject(projectId).map((it) => it.id),
    ...projectReactions.map((r) => r.item_id),
  ]);

  const versions = store.listSnapshotVersions(projectId);
  const prevVersion = versions[versions.length - 1];
  const prevCard = prevVersion ? store.readTasteCard(projectId, prevVersion) : null;
  const version = (prevVersion ?? 0) + 1;
  const kind: "cold" | "full" = realReactions.length < 30 ? "cold" : "full";
  const created_at = opts.now ?? new Date().toISOString();
  const ledger_sha256 = store.ledgerSha256();

  const latestRealByItem = new Map<string, ReactionV2>();
  for (const r of realReactions) {
    latestRealByItem.set(r.item_id, r);
  }

  const vecsByItem = new Map<string, Float32Array>();
  const yesVecs: Float32Array[] = [];
  const noVecs: Float32Array[] = [];
  for (const r of latestRealByItem.values()) {
    const v = store.loadVec(space, model, r.item_id);
    if (!v) continue;
    vecsByItem.set(r.item_id, v);
    if (r.verdict === "y") yesVecs.push(v);
    else noVecs.push(v);
  }

  const stagedVectorFiles = new Map<string, Buffer>();
  const vectors: VectorPrototypeSpec[] = [];
  const yesCentroid = yesVecs.length > 0 ? meanVector(yesVecs) : null;
  const noCentroid = noVecs.length > 0 ? meanVector(noVecs) : null;

  if (yesVecs.length > 0 || noVecs.length > 0) {
    const dim = (yesVecs[0] ?? noVecs[0])!.length;
    const shaMap: Record<string, string> = {};
    let centroidPath: string | undefined;
    let yesProtos: string[] | undefined;
    let noProtos: string[] | undefined;

    if (yesCentroid) {
      const rel = `vectors/${space}-centroid.f32`;
      const buf = f32Buffer(yesCentroid);
      stagedVectorFiles.set(rel, buf);
      shaMap[rel] = sha256Hex(buf);
      centroidPath = rel;
    }
    if (yesVecs.length > 0) {
      yesProtos = deterministicKMeans(yesVecs, 3).map((p, idx) => {
        const rel = `vectors/${space}-yes-${idx}.f32`;
        const buf = f32Buffer(p);
        stagedVectorFiles.set(rel, buf);
        shaMap[rel] = sha256Hex(buf);
        return rel;
      });
    }
    if (noVecs.length > 0) {
      noProtos = deterministicKMeans(noVecs, 3).map((p, idx) => {
        const rel = `vectors/${space}-no-${idx}.f32`;
        const buf = f32Buffer(p);
        stagedVectorFiles.set(rel, buf);
        shaMap[rel] = sha256Hex(buf);
        return rel;
      });
    }
    vectors.push({
      space,
      model,
      dim,
      ...(centroidPath ? { centroid: centroidPath } : {}),
      ...(yesProtos ? { yes_prototypes: yesProtos } : {}),
      ...(noProtos ? { no_prototypes: noProtos } : {}),
      sha256: shaMap,
    });
  }

  const exemplars = {
    yes: pickExemplars(realReactions, "y", yesCentroid, vecsByItem),
    no: pickExemplars(realReactions, "n", noCentroid, vecsByItem),
  };

  const latestTagRow = new Map<string, TagRowV2>();
  for (const t of store.tags()) {
    if (t.project === projectId) latestTagRow.set(t.reaction_id, t);
  }
  const suspiciousIds = new Set<string>();
  const tagsByReaction = new Map<string, readonly string[]>();
  for (const r of realReactions) {
    const tr = latestTagRow.get(r.id);
    if (tr?.suspicious) suspiciousIds.add(r.id);
    const merged = new Set<string>([
      ...r.tags.map((x) => x.trim().toLowerCase()).filter(Boolean),
      ...(tr && !tr.suspicious ? tr.tags.map((x) => x.trim().toLowerCase()).filter(Boolean) : []),
    ]);
    tagsByReaction.set(r.id, [...merged]);
  }

  let claims: MinerClaim[] = [];
  let axes: BinnedAxisSpec[] = [];
  let vocabulary: { readonly yes: readonly string[]; readonly no: readonly string[] } = { yes: [], no: [] };
  let open_questions: string[] = [];

  if (kind === "full") {
    axes = buildBinnedAxes(realReactions, itemsById);
    vocabulary = buildVocabulary(realReactions, suspiciousIds);
    claims = extractClaims(realReactions, itemsById, tagsByReaction, suspiciousIds);
    open_questions = buildOpenQuestions(projectReactions, realReactions, tagsByReaction, axes);
  }

  const evalResult = evaluateHoldout(store, projectId, { space, model, now: created_at });
  const validation =
    evalResult.ok && evalResult.accuracy
      ? {
          heldout_accuracy: evalResult.accuracy.knn7,
          chance: evalResult.accuracy.majorityBaseline,
          n_heldout: evalResult.nTest,
          ...(evalResult.byModality ? { by_modality: evalResult.byModality } : {}),
        }
      : undefined;

  const drift: string[] = [];
  let centroidCosineShift: number | undefined;
  if (prevCard && prevVersion) {
    const rxDelta = projectReactions.length - prevCard.based_on.reactions;
    drift.push(`reactions ${rxDelta >= 0 ? "+" : ""}${rxDelta} since v${prevVersion}`);
    const prevCentroidRel = prevCard.vectors[0]?.centroid;
    if (prevCentroidRel && yesCentroid) {
      const prevVec = store.readSnapshotVector(projectId, prevVersion, prevCentroidRel);
      if (prevVec && prevVec.length === yesCentroid.length) {
        centroidCosineShift = +(1 - cosine(prevVec, yesCentroid)).toFixed(4);
        drift.push(`${space} centroid cosine shift ${centroidCosineShift} vs v${prevVersion}`);
      }
    }
    const prevClaims = new Map(prevCard.claims.map((cl) => [cl.id, cl]));
    const curClaimIds = new Set(claims.map((cl) => cl.id));
    for (const cl of claims) {
      const old = prevClaims.get(cl.id);
      if (!old) drift.push(`new ${cl.status}: ${cl.text}`);
      else if (old.status === "hypothesis" && cl.status === "finding") {
        drift.push(`promoted to finding: ${cl.text}`);
      }
    }
    for (const old of prevClaims.values()) {
      if (!curClaimIds.has(old.id)) drift.push(`dropped claim: ${old.id}`);
    }
  }

  const card: TasteCardV1 = {
    schema: "taste-card/1",
    project: projectId,
    version,
    kind,
    tier: "private-full",
    created_at,
    based_on: {
      reactions: projectReactions.length,
      items: uniqueItems.size,
      ledger_sha256,
      models: { [space]: model },
    },
    ...(validation ? { validation } : {}),
    vectors,
    axes,
    claims,
    vocabulary,
    exemplars,
    drift,
    open_questions,
    proposals: [],
    how_to_use:
      kind === "cold"
        ? `Cold-start taste card for ${projectId} (${realReactions.length} binary verdicts; >= 30 needed for claims). Use vectors and exemplars only.`
        : `Read-only taste card for ${projectId}. Every claim cites >= 3 unique reaction IDs; n < 15 claims are hypotheses. Only the human reacts.`,
  };

  verifySnapshotCitations(card, projectReactions);

  return {
    card,
    evalResult,
    stagedVectorFiles,
    centroidCosineShift,
  };
}
