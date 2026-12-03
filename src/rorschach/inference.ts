import { sha256Hex } from "../ledger/store.ts";
import {
  ALL_RORSCHACH_DIMENSIONS,
  type AxisSignalObservation,
  type EvidenceRef,
  type RorschachDimension,
  type RorschachTrial,
  type SensibilityAxisId,
} from "../schema/types.ts";
import { generateStimulusPair, type StimulusPair } from "./stimuli.ts";

export const SIGMA_SQ_INIT = 1.0;
export const SIGMA_SQ_FLOOR = 0.04;

export interface RorschachPosterior {
  readonly mu: Readonly<Record<RorschachDimension, number>>;
  readonly sigmaSq: Readonly<Record<RorschachDimension, number>>;
  readonly counts: Readonly<Record<RorschachDimension, number>>;
  readonly polishBins: Readonly<Record<"raw" | "crafted" | "glossy", { readonly wins: number; readonly shown: number }>>;
  readonly antiTasteRefs: readonly EvidenceRef[];
  readonly trialCount: number;
  readonly stateSha256: string;
}

/**
 * Somatic dwell-velocity latency weight w(dt):
 * - < 250ms: 0.25 (reflex/accidental-tap guard)
 * - 250..2200ms: 1.25 (decisive somatic conviction)
 * - 2200..6000ms: linear ramp 1.25 -> 0.85
 * - > 6000ms: 0.65 (hesitant deliberation discount)
 */
export function latencyWeight(latencyMs: number): number {
  const dt = Number.isFinite(latencyMs) ? Math.max(0, latencyMs) : 1500;
  if (dt < 250) return 0.25;
  if (dt <= 2200) return 1.25;
  if (dt <= 6000) {
    const frac = (dt - 2200) / (6000 - 2200);
    return +(1.25 - frac * (1.25 - 0.85)).toFixed(4);
  }
  return 0.65;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function createInitialPosterior(): RorschachPosterior {
  const mu = {} as Record<RorschachDimension, number>;
  const sigmaSq = {} as Record<RorschachDimension, number>;
  const counts = {} as Record<RorschachDimension, number>;
  for (const d of ALL_RORSCHACH_DIMENSIONS) {
    mu[d] = 0;
    sigmaSq[d] = SIGMA_SQ_INIT;
    counts[d] = 0;
  }
  const base = {
    mu,
    sigmaSq,
    counts,
    polishBins: {
      raw: { wins: 0, shown: 0 },
      crafted: { wins: 0, shown: 0 },
      glossy: { wins: 0, shown: 0 },
    },
    antiTasteRefs: [] as EvidenceRef[],
    trialCount: 0,
  };
  return {
    ...base,
    stateSha256: sha256Hex(JSON.stringify(base)),
  };
}

/**
 * Pure deterministic online Bayesian Bradley-Terry / Thurstonian update step.
 */
export function updateRorschachPosterior(
  state: RorschachPosterior,
  trial: RorschachTrial,
): RorschachPosterior {
  const mu = { ...state.mu };
  const sigmaSq = { ...state.sigmaSq };
  const counts = { ...state.counts };
  const polishBins = {
    raw: { ...state.polishBins.raw },
    crafted: { ...state.polishBins.crafted },
    glossy: { ...state.polishBins.glossy },
  };
  const antiTasteRefs = [...state.antiTasteRefs];

  if (trial.choice === "skip") {
    const next = { mu, sigmaSq, counts, polishBins, antiTasteRefs, trialCount: state.trialCount + 1 };
    return { ...next, stateSha256: sha256Hex(JSON.stringify(next)) };
  }

  const w = latencyWeight(trial.latencyMs);

  // Track discrete polish curve bins for non-monotonic detection (raw vs crafted vs glossy).
  const binA = trial.stimulusA.polishBin;
  const binB = trial.stimulusB.polishBin;
  if (binA) polishBins[binA].shown++;
  if (binB) polishBins[binB].shown++;
  if (trial.choice === "prefer_a" && binA) polishBins[binA].wins++;
  if (trial.choice === "prefer_b" && binB) polishBins[binB].wins++;

  if (trial.choice === "reject_both") {
    for (const d of ALL_RORSCHACH_DIMENSIONS) {
      const xa = trial.stimulusA.features[d] ?? 0;
      const xb = trial.stimulusB.features[d] ?? 0;
      if (Math.abs(xa) >= 0.5 && Math.abs(xb) >= 0.5 && Math.sign(xa) === Math.sign(xb)) {
        const avg = (xa + xb) / 2;
        mu[d] = +clamp(mu[d] - 0.35 * w * sigmaSq[d] * Math.sign(avg), -3.0, 3.0).toFixed(6);
        counts[d] += 1;
      }
    }
    const sharedTags = trial.stimulusA.traitTags.filter((t) => trial.stimulusB.traitTags.includes(t));
    const rejectedTags =
      sharedTags.length > 0
        ? sharedTags
        : [...new Set([...trial.stimulusA.traitTags.slice(0, 2), ...trial.stimulusB.traitTags.slice(0, 2)])];
    for (const tag of rejectedTags) {
      antiTasteRefs.push({
        id: `ev:rorschach:anti:${sha256Hex(`${trial.trialId}|${tag}`).slice(0, 10)}`,
        modality: "rorschach",
        valence: "anti-taste",
        label: `Rejected Rorschach trait: ${tag}`,
        weight: +Math.min(1, 0.72 * (w / 1.25)).toFixed(3),
        tier: "public-card",
        observedAt: trial.recordedAt,
      });
    }
  } else {
    const t = trial.choice === "prefer_a" ? 1 : 0;
    const diff: Partial<Record<RorschachDimension, number>> = {};
    let eta = 0;
    let varSum = 0;

    for (const d of ALL_RORSCHACH_DIMENSIONS) {
      const dk = (trial.stimulusA.features[d] ?? 0) - (trial.stimulusB.features[d] ?? 0);
      if (Math.abs(dk) < 1e-6) continue;
      diff[d] = dk;
      eta += dk * mu[d];
      varSum += dk * dk * sigmaSq[d];
    }

    const s = Math.sqrt(1 + varSum);
    const p = 1 / (1 + Math.exp(-eta / s));
    const pVar = p * (1 - p);

    for (const [dKey, dk] of Object.entries(diff) as Array<[RorschachDimension, number]>) {
      const curSigmaSq = sigmaSq[dKey];
      const deltaMu = ((w * curSigmaSq * dk) / s) * (t - p);
      mu[dKey] = +clamp(mu[dKey] + deltaMu, -3.0, 3.0).toFixed(6);
      const contraction = (w * curSigmaSq * dk * dk) / (s * s) * pVar;
      sigmaSq[dKey] = +Math.max(SIGMA_SQ_FLOOR, curSigmaSq * (1 - Math.min(0.85, contraction))).toFixed(6);
      counts[dKey] += 1;
    }
  }

  const next = {
    mu,
    sigmaSq,
    counts,
    polishBins,
    antiTasteRefs,
    trialCount: state.trialCount + 1,
  };
  return {
    ...next,
    stateSha256: sha256Hex(JSON.stringify(next)),
  };
}

/**
 * Deterministically replays any sequence of RorschachTrial rows from scratch.
 */
export function replayRorschachTrials(trials: readonly RorschachTrial[]): RorschachPosterior {
  let state = createInitialPosterior();
  for (const trial of trials) {
    state = updateRorschachPosterior(state, trial);
  }
  return state;
}

/**
 * Active-uncertainty scheduler picking the highest-variance dimension for the next pairwise trial.
 */
export function selectNextStimulusPair(state: RorschachPosterior, stepSeed: number): StimulusPair {
  const ranked = [...ALL_RORSCHACH_DIMENSIONS].sort(
    (a, b) => state.sigmaSq[b] - state.sigmaSq[a] || state.counts[a] - state.counts[b] || a.localeCompare(b),
  );
  const dim = ranked[0]!;
  return generateStimulusPair(dim, stepSeed, {
    includeCraftedMid: dim === "polish_curve" && state.counts[dim] % 2 === 1,
  });
}

export function posteriorScore(mu: number): number {
  return +Math.tanh(mu / 1.5).toFixed(4);
}

export function posteriorConfidence(sigmaSq: number, n: number): number {
  if (n <= 0) return 0;
  const sigma = Math.sqrt(Math.max(SIGMA_SQ_FLOOR, sigmaSq));
  const raw = (1 - sigma / Math.sqrt(SIGMA_SQ_INIT)) * (1 - Math.exp(-n / 4));
  return +clamp(raw, 0, 0.98).toFixed(4);
}

const RORSCHACH_TO_SENSIBILITY: Readonly<Record<RorschachDimension, SensibilityAxisId>> = {
  spatial_density: "structural_density",
  chromatic_tension: "contrast_sharpness",
  surface_tactility: "ornament_vs_restraint",
  typographic_voice: "emotional_temperature",
  motion_physics: "temporal_pacing",
  polish_curve: "craft_vs_gloss",
  symmetry_vs_tension: "symmetry_vs_tension",
};

export function projectRorschachToAxisSignals(
  posterior: RorschachPosterior,
  observedAt: string,
): { readonly signals: readonly AxisSignalObservation[]; readonly evidence: readonly EvidenceRef[] } {
  const signals: AxisSignalObservation[] = [];
  const evidence: EvidenceRef[] = [...posterior.antiTasteRefs];

  for (const dim of ALL_RORSCHACH_DIMENSIONS) {
    const n = posterior.counts[dim];
    if (n <= 0) continue;
    const score = posteriorScore(posterior.mu[dim]);
    const conf = posteriorConfidence(posterior.sigmaSq[dim], n);
    const axis = RORSCHACH_TO_SENSIBILITY[dim];
    const dir = dim === "typographic_voice" ? -score : score; // technical mono -> cooler/clinical; literary serif -> warmer

    const ev: EvidenceRef = {
      id: `ev:rorschach:${dim}:${n}`,
      modality: "rorschach",
      valence: "affinity",
      label: `Rorschach ${dim.replace(/_/g, " ")} (score=${score.toFixed(2)}, n=${n})`,
      weight: Math.max(0.25, conf),
      tier: "public-card",
      observedAt,
    };
    evidence.push(ev);
    signals.push({
      axis,
      direction: dir,
      weight: Math.max(0.4, conf * 1.2),
      modality: "rorschach",
      evidence: ev,
    });
  }

  return { signals, evidence };
}
