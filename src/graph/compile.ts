import { generateBallotProposals, type DesignTokenTarget } from "../engine/ballot.ts";
import { hslToHex } from "../engine/contrast.ts";
import { mineProjectCard } from "../engine/miner.ts";
import { runOfflineScribe } from "../engine/scribe.ts";
import type { TasteStore } from "../ledger/store.ts";
import {
  replayRorschachTrials,
  projectRorschachToAxisSignals,
  type RorschachPosterior,
} from "../rorschach/inference.ts";
import {
  ALL_SENSIBILITY_AXES,
  ALL_SIGNAL_MODALITIES,
  SENSIBILITY_AXIS_META,
  type AxisSignalObservation,
  type DerivedVisualTokens,
  type DomainSignature,
  type EvidenceRef,
  type NormalizedModalityBatch,
  type SensibilityAxis,
  type SensibilityAxisId,
  type SignalModalityId,
  type TasteCardV1,
  type TasteGraphV1,
  type WorldviewDeclaration,
} from "../schema/types.ts";
import { assertValidProjectSlug } from "../schema/validate.ts";
import { canonicalSha256 } from "../security/redact.ts";
import { mergeWarningCounts } from "../security/sanitize.ts";
import { compileTasteMarkdown } from "./markdown.ts";

export interface CompileProjectOptions {
  readonly now?: string;
  readonly batches?: readonly NormalizedModalityBatch[];
  readonly worldview?: WorldviewDeclaration | null;
  readonly ballotTarget?: DesignTokenTarget;
  readonly writeSnapshot?: boolean;
}

export interface CompiledProjectSnapshot {
  readonly version: number;
  readonly snapshotDir?: string;
  readonly card: TasteCardV1;
  readonly graph: TasteGraphV1;
  readonly markdown: string;
  readonly rorschach: RorschachPosterior;
  readonly centroidCosineShift?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function deriveVisualTokens(
  axes: readonly SensibilityAxis[],
  rorschach: RorschachPosterior,
): DerivedVisualTokens {
  const byId = new Map(axes.map((a) => [a.id, a.score]));
  const contrast = byId.get("contrast_sharpness") ?? 0.5;
  const temp = byId.get("emotional_temperature") ?? -0.2;
  const density = byId.get("structural_density") ?? 0.3;
  const ornament = byId.get("ornament_vs_restraint") ?? -0.4;
  const pacing = byId.get("temporal_pacing") ?? 0.2;

  const luminancePole: DerivedVisualTokens["luminancePole"] =
    contrast > 0.35 && temp <= 0.15
      ? "void-dark"
      : temp > 0.35
        ? "warm-paper"
        : contrast > 0.5
          ? "brutalist-bw"
          : "balanced-neutral";

  const accentHueDeg =
    luminancePole === "void-dark"
      ? Math.round(70 + clamp(-temp, -0.5, 0.5) * 30) // lime-gold -> chartreuse range
      : luminancePole === "warm-paper"
        ? 28
        : 205;
  const chromaLevel = +clamp(0.45 + contrast * 0.35, 0.2, 0.92).toFixed(2);
  const surfaceStyle: DerivedVisualTokens["surfaceStyle"] =
    rorschach.mu.surface_tactility < -0.2
      ? "analog-grain"
      : ornament < -0.25
        ? "hairline-wireframe"
        : ornament > 0.35
          ? "frosted-layer"
          : "sharp-slab";
  const typographicVoice: DerivedVisualTokens["typographicVoice"] =
    rorschach.mu.typographic_voice > 0.2
      ? "technical-mono"
      : rorschach.mu.typographic_voice < -0.2
        ? "literary-serif"
        : density > 0.2
          ? "grotesque"
          : "expressive-display";
  const motionProfile: DerivedVisualTokens["motionProfile"] =
    pacing > 0.25 ? "instant-snap" : pacing < -0.25 ? "quiet-stillness" : "damped-spring";
  const densityStepPx = density > 0.35 ? 4 : density < -0.35 ? 10 : 6;
  const borderRadiusPx = ornament < -0.3 ? 0 : ornament < 0.25 ? 2 : 8;

  return {
    luminancePole,
    accentHueDeg,
    chromaLevel,
    contrastRatioTarget: 4.5,
    surfaceStyle,
    typographicVoice,
    motionProfile,
    densityStepPx,
    borderRadiusPx,
  };
}

function buildBallotTargetFromTokens(tokens: DerivedVisualTokens): DesignTokenTarget {
  const accent = hslToHex(tokens.accentHueDeg, Math.round(tokens.chromaLevel * 100), 50);
  return {
    consumer: "os-theme",
    dark: {
      bg: tokens.luminancePole === "void-dark" ? "#0F0F0F" : "#141619",
      surface: tokens.luminancePole === "void-dark" ? "#1A1A1A" : "#1F2329",
      text: "#E5E5E5",
      borderStrong: "#666666",
      accent,
      onAccent: "#0F0F0F",
    },
    light: {
      bg: tokens.luminancePole === "warm-paper" ? "#FBF6EC" : "#F7F7F5",
      text: "#181818",
      accent,
    },
    radiusMaxPx: tokens.borderRadiusPx,
  };
}

function inferLedgerAxisSignals(store: TasteStore, projectId: string): AxisSignalObservation[] {
  const out: AxisSignalObservation[] = [];
  const items = store.catalogue();
  const reactions = store.effectiveReactions(projectId);

  for (const r of reactions) {
    if (r.verdict !== "y" && r.verdict !== "n") continue;
    const item = items.get(r.item_id);
    if (!item) continue;
    const mult = r.verdict === "y" ? 1 : -1;
    const tags = new Set([
      ...r.tags.map((t) => t.toLowerCase()),
      ...Object.entries(item.labels ?? {}).map(([k, v]) => `${k.toLowerCase()}=${String(v).toLowerCase()}`),
    ]);

    const add = (axis: SensibilityAxisId, dir: number, label: string) => {
      const ev: EvidenceRef = {
        id: r.id,
        modality: item.signalDomain,
        valence: r.verdict === "y" ? "affinity" : "anti-taste",
        label,
        weight: 0.75,
        tier: "scoped-lens",
        observedAt: r.ts,
      };
      out.push({ axis, direction: dir * mult, weight: 0.7, modality: item.signalDomain, evidence: ev });
    };

    if (tags.has("dense") || tags.has("swiss-grid") || tags.has("cockpit")) {
      add("structural_density", 0.7, `Dense grid reaction (${r.verdict})`);
    }
    if (tags.has("minimal") || tags.has("brutalist") || tags.has("restrained")) {
      add("ornament_vs_restraint", -0.7, `Restrained design reaction (${r.verdict})`);
    }
    if (tags.has("high-contrast") || tags.has("monochrome") || tags.has("nocturnal")) {
      add("contrast_sharpness", 0.75, `High-contrast reaction (${r.verdict})`);
    }
    if (tags.has("polish=glossy-commercial") || tags.has("polish=glossy") || tags.has("glossy-commercial")) {
      add("craft_vs_gloss", 0.85, `Glossy commercial reaction (${r.verdict})`);
    }
    if (tags.has("polish=raw")) {
      add("craft_vs_gloss", -0.65, `Raw unpolished reaction (${r.verdict})`);
    }
    if (tags.has("asymmetric") || tags.has("asymmetric-tension")) {
      add("symmetry_vs_tension", 0.7, `Asymmetric tension reaction (${r.verdict})`);
    }
  }
  return out;
}

/**
 * Full deterministic compilation pipeline for a project lens:
 * 1. Offline Scribe (non-destructive tagging + prompt-injection guard)
 * 2. Skeptical Miner + Zero-GPU Chronological 80/20 Held-Out Eval
 * 3. Rorschach Bayesian Bradley-Terry replay + 7-Modality Cross-Modal Axis Fusion
 * 4. Target-Agnostic WCAG AA Ballot (<=5 evidence-cited proposals)
 * 5. Canonical TasteGraphV1 + TasteCardV1 + TASTE.md generation + atomic snapshot persistence
 */
export function compileProjectSnapshot(
  store: TasteStore,
  projectId: string,
  opts: CompileProjectOptions = {},
): CompiledProjectSnapshot {
  assertValidProjectSlug(projectId);
  if (!store.hasProject(projectId)) {
    throw new Error(`Unknown project: ${projectId}`);
  }
  const now = opts.now ?? new Date().toISOString();

  // 1. Offline Scribe
  runOfflineScribe(store, { project: projectId, now });

  // 2. Skeptical Miner + Held-out Eval
  const mined = mineProjectCard(store, projectId, { now });

  // 3. Rorschach Replay + Cross-Modal Axis Signals
  const trials = store.rorschachTrials(projectId);
  const rorschach = replayRorschachTrials(trials);
  const rorProj = projectRorschachToAxisSignals(rorschach, now);

  const allSignals: AxisSignalObservation[] = [
    ...inferLedgerAxisSignals(store, projectId),
    ...rorProj.signals,
  ];
  const allEvidence: EvidenceRef[] = [...rorProj.evidence];
  const warnings: Record<string, number> = {};
  const taxonomy: Partial<Record<SignalModalityId, DomainSignature>> = {};

  // Surface Scribe suspicious count as a non-echoing sanitization warning.
  const suspiciousCount = store.tags().filter((t) => t.project === projectId && t.suspicious).length;
  if (suspiciousCount > 0) warnings["scribe-suspicious-notes"] = suspiciousCount;

  for (const batch of opts.batches ?? []) {
    mergeWarningCounts(warnings, batch.warnings);
    allSignals.push(...batch.axisSignals);
    allEvidence.push(...batch.evidence);
    taxonomy[batch.modality] = batch.signature;
  }

  // Build modality counts from both store items and rorschach/worldview.
  const perModalityCounts: Record<SignalModalityId, number> = {
    music: 0,
    bookmarks: 0,
    rorschach: trials.length,
    art: 0,
    books: 0,
    movies: 0,
    worldview: 0,
  };
  for (const item of store.itemsForProject(projectId)) {
    perModalityCounts[item.signalDomain] = (perModalityCounts[item.signalDomain] ?? 0) + 1;
  }

  const worldview = opts.worldview === undefined ? store.loadWorldview() : opts.worldview;
  if (worldview) {
    perModalityCounts.worldview =
      worldview.epistemicPostures.length +
      worldview.traditionsAndAnchors.length +
      worldview.ethicalCommitments.length +
      worldview.rhetoricalRedLines.length +
      worldview.productiveTensions.length;
  }

  const presentModalities = ALL_SIGNAL_MODALITIES.filter((m) => perModalityCounts[m] > 0);
  const missingModalities = ALL_SIGNAL_MODALITIES.filter((m) => perModalityCounts[m] === 0);

  // Detect non-monotonic polish peak from Miner binned axes or Rorschach polishBins.
  const polishBinned = mined.card.axes.find((a) => a.name.toLowerCase() === "polish");
  let nonMonotonicPeak: "raw" | "crafted" | "glossy" | "none" = "none";
  if (polishBinned?.nonMonotonic) {
    const bestBin = [...polishBinned.bins].sort((a, b) => b.yes_rate - a.yes_rate)[0]?.range.toLowerCase();
    if (bestBin === "crafted") nonMonotonicPeak = "crafted";
    else if (bestBin === "raw") nonMonotonicPeak = "raw";
    else if (bestBin?.startsWith("glossy")) nonMonotonicPeak = "glossy";
  } else {
    const pb = rorschach.polishBins;
    const rate = (k: "raw" | "crafted" | "glossy") => (pb[k].shown > 0 ? pb[k].wins / pb[k].shown : -1);
    if (pb.crafted.shown > 0 && rate("crafted") > rate("raw") && rate("crafted") > rate("glossy")) {
      nonMonotonicPeak = "crafted";
    }
  }

  // Synthesize the 10 continuous sensibility axes.
  const axes: SensibilityAxis[] = ALL_SENSIBILITY_AXES.map((axisId) => {
    const relevant = allSignals.filter((s) => s.axis === axisId);
    const meta = SENSIBILITY_AXIS_META[axisId];
    if (relevant.length === 0) {
      return {
        id: axisId,
        poles: { negative: meta.negative, positive: meta.positive },
        score: 0,
        uncertainty: 1.0,
        confidence: 0,
        sampleSize: 0,
        ...(axisId === "craft_vs_gloss" ? { nonMonotonicPeak } : {}),
        modalitiesContributing: [],
        evidenceRefs: [],
        antiSignals: [],
      };
    }

    let wSum = 0;
    let weightedDir = 0;
    const modSet = new Set<SignalModalityId>();
    const posRefs: EvidenceRef[] = [];
    const antiRefs: EvidenceRef[] = [];
    const seenIds = new Set<string>();

    for (const obs of relevant) {
      const w = Math.max(0.05, obs.weight);
      wSum += w;
      weightedDir += obs.direction * w;
      modSet.add(obs.modality);
      if (!seenIds.has(obs.evidence.id)) {
        seenIds.add(obs.evidence.id);
        if (obs.evidence.valence === "anti-taste") antiRefs.push(obs.evidence);
        else posRefs.push(obs.evidence);
      }
    }

    const score = +clamp(weightedDir / wSum, -1, 1).toFixed(4);
    const n = relevant.length;
    const uncertainty = +clamp(1 / Math.sqrt(1 + n * 0.85), 0.12, 1.0).toFixed(4);
    const breadthBoost = Math.min(1.0, 0.72 + modSet.size * 0.12);
    const confidence = +clamp((1 - Math.exp(-n / 5)) * breadthBoost * (1 - uncertainty * 0.35), 0, 0.98).toFixed(4);

    return {
      id: axisId,
      poles: { negative: meta.negative, positive: meta.positive },
      score,
      uncertainty,
      confidence,
      sampleSize: n,
      ...(axisId === "craft_vs_gloss" ? { nonMonotonicPeak } : {}),
      modalitiesContributing: [...modSet].sort(),
      evidenceRefs: posRefs.slice(0, 12),
      antiSignals: antiRefs.slice(0, 12),
    };
  });

  const visualTokens = deriveVisualTokens(axes, rorschach);

  // 4. Target-Agnostic Read-Only WCAG AA Ballot
  const projectReactions = store.effectiveReactions(projectId);
  const ballotTarget = opts.ballotTarget ?? buildBallotTargetFromTokens(visualTokens);
  const proposals = generateBallotProposals(mined.card, projectReactions, ballotTarget);
  const finalCard: TasteCardV1 = { ...mined.card, proposals };

  // Deduplicate evidence & extract anti-taste and frontier lists.
  const dedupEvidence = new Map<string, EvidenceRef>();
  for (const ev of allEvidence) {
    dedupEvidence.set(ev.id, ev);
  }
  const evidenceIndex = [...dedupEvidence.values()].sort((a, b) => a.id.localeCompare(b.id));
  const antiTasteRules = evidenceIndex.filter((e) => e.valence === "anti-taste").slice(0, 24);
  const frontierCuriosities = evidenceIndex.filter((e) => e.valence === "frontier").slice(0, 16);

  const prevVersions = store.listSnapshotVersions(projectId);
  const prevVersion = prevVersions[prevVersions.length - 1];
  const prevGraph = prevVersion ? store.readTasteGraph(projectId, prevVersion) : null;

  const reactionTs = projectReactions.map((r) => r.ts).sort();
  const rorSha = store.rorschachLogSha256();

  const graphBody: Omit<TasteGraphV1, "integrity"> = {
    schemaVersion: 1,
    snapshotId: `snap-${projectId}-v${finalCard.version}`,
    project: projectId,
    generatedAt: now,
    tier: "private-full",
    coverage: {
      presentModalities,
      missingModalities,
      perModalityCounts,
    },
    ...(mined.evalResult.ok && mined.evalResult.accuracy
      ? {
          validation: {
            ...mined.evalResult.accuracy,
            nHeldout: mined.evalResult.nTest,
          },
        }
      : {}),
    provenance: {
      ledgerSha256: finalCard.based_on.ledger_sha256,
      evidenceIndex,
      rorschachTrialCount: trials.length,
      ...(rorSha ? { rorschachLogSha256: rorSha } : {}),
      sanitizationWarnings: warnings,
    },
    taxonomy: {
      ...taxonomy,
      visualTokens,
    },
    sensibility: {
      axes,
      antiTasteRules,
      frontierCuriosities,
    },
    temporal: {
      ...(reactionTs[0] ? { windowStart: reactionTs[0] } : {}),
      ...(reactionTs[reactionTs.length - 1] ? { windowEnd: reactionTs[reactionTs.length - 1] } : {}),
      ...(prevGraph ? { parentSnapshotId: prevGraph.snapshotId } : {}),
    },
    ...(worldview ? { worldview } : {}),
  };

  const graph: TasteGraphV1 = {
    ...graphBody,
    integrity: {
      canonicalSha256: canonicalSha256(graphBody),
    },
  };

  // 5. Canonical TASTE.md
  const mdDoc = compileTasteMarkdown(graph, finalCard);

  let snapshotDir: string | undefined;
  if (opts.writeSnapshot !== false) {
    const staged = new Map<string, Buffer | string>();
    for (const [rel, buf] of mined.stagedVectorFiles) {
      staged.set(rel, buf);
    }
    staged.set("taste-card.v1.json", `${JSON.stringify(finalCard, null, 2)}\n`);
    staged.set("taste-graph.v1.json", `${JSON.stringify(graph, null, 2)}\n`);
    staged.set("proposals.v1.json", `${JSON.stringify({ schema: "taste-proposals/1", project: projectId, version: finalCard.version, created_at: now, proposals }, null, 2)}\n`);
    staged.set("TASTE.md", mdDoc.markdown);
    snapshotDir = store.writeSnapshotFiles(projectId, finalCard.version, staged);
  }

  return {
    version: finalCard.version,
    snapshotDir,
    card: finalCard,
    graph,
    markdown: mdDoc.markdown,
    rorschach,
    centroidCosineShift: mined.centroidCosineShift,
  };
}
