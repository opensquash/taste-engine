import type { TasteStore } from "../ledger/store.ts";
import type {
  HoldoutEvalResult,
  HoldoutEvalRow,
  ModalityBreakdown,
  ReactionV2,
} from "../schema/types.ts";
import {
  cosine,
  ensureLocalVectors,
  LOCAL_VECTOR_MODEL,
  LOCAL_VECTOR_SPACE,
  meanVector,
} from "./vectorize.ts";

/**
 * Returns one latest binary ("y" | "n") non-excluded human reaction per item in chronological order.
 * Explicitly excludes "m", unrated (null), and excluded self-test rows.
 */
export function labelledReactions(store: TasteStore, projectId: string): ReactionV2[] {
  const effective = store
    .effectiveReactions(projectId)
    .filter((r) => r.verdict === "y" || r.verdict === "n");
  const latestByItem = new Map<string, ReactionV2>();
  for (const r of effective) {
    latestByItem.set(r.item_id, r);
  }
  return [...latestByItem.values()].sort(
    (a, b) => a.ts.localeCompare(b.ts) || a.item_id.localeCompare(b.item_id),
  );
}

/**
 * Chronological 80/20 held-out predictive validation gate.
 * Uses zero-GPU local feature vectors by default, or any configured .f32 embedding space.
 */
export function evaluateHoldout(
  store: TasteStore,
  projectId: string,
  opts: {
    readonly space?: "local-feature" | "text" | "image" | "audio";
    readonly model?: string;
    readonly minLabelled?: number;
    readonly k?: number;
    readonly now?: string;
  } = {},
): HoldoutEvalResult {
  const space = opts.space ?? LOCAL_VECTOR_SPACE;
  const model = opts.model ?? LOCAL_VECTOR_MODEL;
  const minLabelled = opts.minLabelled ?? 20;
  const kParam = opts.k ?? 7;
  const evaluatedAt = opts.now ?? new Date().toISOString();

  if (space === LOCAL_VECTOR_SPACE && model === LOCAL_VECTOR_MODEL) {
    ensureLocalVectors(store, projectId);
  }

  const labelled = labelledReactions(store, projectId);
  const catalogue = store.catalogue();
  const withVec: Array<{ readonly r: ReactionV2; readonly v: Float32Array }> = [];
  for (const r of labelled) {
    const v = store.loadVec(space, model, r.item_id);
    if (v) withVec.push({ r, v });
  }

  if (withVec.length < minLabelled) {
    return {
      ok: false,
      reason: `Only ${withVec.length} labelled binary items have vectors (minimum required: ${minLabelled})`,
      project: projectId,
      space,
      model,
      evaluatedAt,
      nLabelled: withVec.length,
      nTrain: 0,
      nTest: 0,
    };
  }

  const cut = Math.floor(withVec.length * 0.8);
  const train = withVec.slice(0, cut);
  const test = withVec.slice(cut);

  if (train.length === 0 || test.length === 0) {
    return {
      ok: false,
      reason: "Insufficient split size for chronological 80/20 evaluation",
      project: projectId,
      space,
      model,
      evaluatedAt,
      nLabelled: withVec.length,
      nTrain: train.length,
      nTest: test.length,
    };
  }

  const yesTrain = train.filter((x) => x.r.verdict === "y").map((x) => x.v);
  const noTrain = train.filter((x) => x.r.verdict === "n").map((x) => x.v);
  const yesCentroid = yesTrain.length > 0 ? meanVector(yesTrain) : null;
  const noCentroid = noTrain.length > 0 ? meanVector(noTrain) : null;
  const trainYesRate = yesTrain.length / train.length;
  const majorityIsYes = trainYesRate >= 0.5;

  const predictKnn = (vec: Float32Array): boolean => {
    const k = Math.min(kParam, train.length);
    const ranked = train
      .map((x) => ({ y: x.r.verdict === "y", sim: cosine(vec, x.v), id: x.r.item_id }))
      .sort((a, b) => b.sim - a.sim || a.id.localeCompare(b.id))
      .slice(0, k);
    let yesScore = 0;
    let noScore = 0;
    for (const neighbor of ranked) {
      const w = Math.max(0.05, neighbor.sim + 1);
      if (neighbor.y) yesScore += w;
      else noScore += w;
    }
    return yesScore >= noScore;
  };

  let centroidHits = 0;
  let knnHits = 0;
  const rows: HoldoutEvalRow[] = test.map(({ r, v }) => {
    const centroidPred =
      yesCentroid && noCentroid
        ? cosine(v, yesCentroid) >= cosine(v, noCentroid)
        : yesCentroid
          ? true
          : noCentroid
            ? false
            : majorityIsYes;
    const knnPred = predictKnn(v);
    const truthIsYes = r.verdict === "y";
    if (centroidPred === truthIsYes) centroidHits++;
    if (knnPred === truthIsYes) knnHits++;
    const item = catalogue.get(r.item_id);
    return {
      item_id: r.item_id,
      modality: item?.signalDomain ?? item?.modality ?? "other",
      truth: r.verdict === "y" ? "y" : "n",
      centroid: centroidPred ? "y" : "n",
      knn: knnPred ? "y" : "n",
    };
  });

  const majorityHits = test.filter((x) => (x.r.verdict === "y") === majorityIsYes).length;
  const centroidAcc = +(centroidHits / test.length).toFixed(3);
  const knnAcc = +(knnHits / test.length).toFixed(3);
  const majorityAcc = +(majorityHits / test.length).toFixed(3);

  const grouped = new Map<string, HoldoutEvalRow[]>();
  for (const row of rows) {
    const arr = grouped.get(row.modality) ?? [];
    arr.push(row);
    grouped.set(row.modality, arr);
  }
  const byModality: Record<string, ModalityBreakdown> = {};
  for (const [mod, mRows] of [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const mc = mRows.filter((r) => r.centroid === r.truth).length / mRows.length;
    const mk = mRows.filter((r) => r.knn === r.truth).length / mRows.length;
    const mm = mRows.filter((r) => (r.truth === "y") === majorityIsYes).length / mRows.length;
    byModality[mod] = {
      n: mRows.length,
      centroid: +mc.toFixed(3),
      knn7: +mk.toFixed(3),
      majorityBaseline: +mm.toFixed(3),
    };
  }

  return {
    ok: true,
    project: projectId,
    space,
    model,
    evaluatedAt,
    nLabelled: withVec.length,
    nTrain: train.length,
    nTest: test.length,
    accuracy: {
      centroid: centroidAcc,
      knn7: knnAcc,
      majorityBaseline: majorityAcc,
      liftOverChance: +(knnAcc - majorityAcc).toFixed(3),
    },
    byModality,
    rows,
  };
}
