import type { TasteCardV1, TasteDiffV1, TasteGraphV1 } from "../schema/types.ts";

export function diffTasteSnapshots(
  older: TasteGraphV1,
  newer: TasteGraphV1,
  olderCard?: TasteCardV1 | null,
  newerCard?: TasteCardV1 | null,
  centroidCosineShift?: number,
): TasteDiffV1 {
  const oldAxes = new Map(older.sensibility.axes.map((a) => [a.id, a]));
  const bedrockAxes: Array<{ readonly id: TasteGraphV1["sensibility"]["axes"][number]["id"]; readonly score: number; readonly delta: number }> = [];
  const risingAxes: Array<{ readonly id: TasteGraphV1["sensibility"]["axes"][number]["id"]; readonly from: number; readonly to: number; readonly delta: number }> = [];
  const fadingAxes: Array<{ readonly id: TasteGraphV1["sensibility"]["axes"][number]["id"]; readonly from: number; readonly to: number; readonly delta: number }> = [];

  for (const ax of newer.sensibility.axes) {
    const prev = oldAxes.get(ax.id);
    if (!prev || (prev.sampleSize === 0 && ax.sampleSize === 0)) continue;
    const delta = +(ax.score - prev.score).toFixed(4);
    if (Math.abs(delta) <= 0.12 && ax.sampleSize > 0 && prev.sampleSize > 0) {
      bedrockAxes.push({ id: ax.id, score: ax.score, delta });
    } else if (delta > 0.12) {
      risingAxes.push({ id: ax.id, from: prev.score, to: ax.score, delta });
    } else if (delta < -0.12) {
      fadingAxes.push({ id: ax.id, from: prev.score, to: ax.score, delta });
    }
  }

  const oldAnti = new Set(older.sensibility.antiTasteRules.map((e) => e.label));
  const newAntiTaste = newer.sensibility.antiTasteRules
    .map((e) => e.label)
    .filter((l) => !oldAnti.has(l));

  const collectClusters = (g: TasteGraphV1): Set<string> => {
    const set = new Set<string>();
    for (const [k, sig] of Object.entries(g.taxonomy)) {
      if (k === "visualTokens" || !sig || !("topClusters" in sig)) continue;
      for (const c of sig.topClusters) set.add(`${k}:${c.name}`);
    }
    return set;
  };

  const oldClusters = collectClusters(older);
  const newClustersSet = collectClusters(newer);
  const newClusters = [...newClustersSet].filter((c) => !oldClusters.has(c)).sort();
  const droppedClusters = [...oldClusters].filter((c) => !newClustersSet.has(c)).sort();

  const promotedFindings: string[] = [];
  if (olderCard && newerCard) {
    const oldClaims = new Map(olderCard.claims.map((c) => [c.id, c]));
    for (const cl of newerCard.claims) {
      const prev = oldClaims.get(cl.id);
      if (cl.status === "finding" && (!prev || prev.status === "hypothesis")) {
        promotedFindings.push(cl.text);
      }
    }
  }

  const reactionDelta =
    olderCard && newerCard
      ? newerCard.based_on.reactions - olderCard.based_on.reactions
      : newer.provenance.evidenceIndex.length - older.provenance.evidenceIndex.length;

  return {
    olderSnapshotId: older.snapshotId,
    newerSnapshotId: newer.snapshotId,
    project: newer.project,
    reactionDelta,
    ...(centroidCosineShift !== undefined ? { centroidCosineShift } : {}),
    bedrockAxes,
    risingAxes,
    fadingAxes,
    newAntiTaste,
    newClusters,
    droppedClusters,
    promotedFindings,
  };
}
