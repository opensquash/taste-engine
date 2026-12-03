import { describe, expect, test } from "bun:test";
import {
  createInitialPosterior,
  latencyWeight,
  posteriorScore,
  renderStimulusSvg,
  replayRorschachTrials,
  selectNextStimulusPair,
  updateRorschachPosterior,
} from "../src/rorschach/index.ts";
import { ALL_RORSCHACH_DIMENSIONS, type RorschachTrial } from "../src/schema/types.ts";

describe("Rorschach pairwise Bayesian Bradley-Terry engine", () => {
  test("recovers synthetic ground-truth signs with >=90% accuracy in 24 trials with monotonic uncertainty drop", () => {
    const groundTruth: Record<(typeof ALL_RORSCHACH_DIMENSIONS)[number], number> = {
      spatial_density: 1,
      chromatic_tension: 1,
      surface_tactility: -1,
      typographic_voice: 1,
      motion_physics: -1,
      polish_curve: -1,
      symmetry_vs_tension: 1,
    };

    let state = createInitialPosterior();
    const trials: RorschachTrial[] = [];

    for (let step = 1; step <= 24; step++) {
      const pair = selectNextStimulusPair(state, step);
      const dim = pair.dimension;
      const prevVar = state.sigmaSq[dim];

      const fa = pair.stimulusA.features[dim] ?? 0;
      const fb = pair.stimulusB.features[dim] ?? 0;
      const want = groundTruth[dim];
      const choice = fa * want >= fb * want ? "prefer_a" : "prefer_b";

      const trial: RorschachTrial = {
        schemaVersion: 1,
        trialId: `tr-${step}`,
        project: "default",
        stimulusA: pair.stimulusA,
        stimulusB: pair.stimulusB,
        choice,
        latencyMs: 950,
        recordedAt: `2026-04-01T00:${String(step).padStart(2, "0")}:00Z`,
      };
      trials.push(trial);
      state = updateRorschachPosterior(state, trial);

      // Uncertainty contracts monotonically on updated dimension.
      expect(state.sigmaSq[dim]).toBeLessThanOrEqual(prevVar);
    }

    let correct = 0;
    for (const dim of ALL_RORSCHACH_DIMENSIONS) {
      if (Math.sign(posteriorScore(state.mu[dim])) === groundTruth[dim]) correct++;
    }
    expect(correct / ALL_RORSCHACH_DIMENSIONS.length).toBeGreaterThanOrEqual(0.9);

    // Replaying JSONL trials twice produces byte-identical posterior state & SHA-256.
    const replay1 = replayRorschachTrials(trials);
    const replay2 = replayRorschachTrials(trials);
    expect(replay1.stateSha256).toBe(replay2.stateSha256);
    expect(replay1.stateSha256).toBe(state.stateSha256);
  });

  test("weights decisive latency > hesitant latency > reflex guard and captures reject_both anti-taste", () => {
    expect(latencyWeight(900)).toBeGreaterThan(latencyWeight(8000));
    expect(latencyWeight(900)).toBeGreaterThan(latencyWeight(120));

    const init = createInitialPosterior();
    const pair = selectNextStimulusPair(init, 1);

    const fast = updateRorschachPosterior(init, {
      schemaVersion: 1,
      trialId: "fast",
      project: "default",
      stimulusA: pair.stimulusA,
      stimulusB: pair.stimulusB,
      choice: "prefer_a",
      latencyMs: 900,
      recordedAt: "2026-04-01T00:00:00Z",
    });
    const slow = updateRorschachPosterior(init, {
      schemaVersion: 1,
      trialId: "slow",
      project: "default",
      stimulusA: pair.stimulusA,
      stimulusB: pair.stimulusB,
      choice: "prefer_a",
      latencyMs: 8000,
      recordedAt: "2026-04-01T00:00:00Z",
    });
    const reflex = updateRorschachPosterior(init, {
      schemaVersion: 1,
      trialId: "reflex",
      project: "default",
      stimulusA: pair.stimulusA,
      stimulusB: pair.stimulusB,
      choice: "prefer_a",
      latencyMs: 120,
      recordedAt: "2026-04-01T00:00:00Z",
    });

    const d = pair.dimension;
    expect(Math.abs(fast.mu[d])).toBeGreaterThan(Math.abs(slow.mu[d]));
    expect(Math.abs(fast.mu[d])).toBeGreaterThan(Math.abs(reflex.mu[d]));

    const rejected = updateRorschachPosterior(init, {
      schemaVersion: 1,
      trialId: "rej",
      project: "default",
      stimulusA: pair.stimulusA,
      stimulusB: pair.stimulusB,
      choice: "reject_both",
      latencyMs: 1100,
      recordedAt: "2026-04-01T00:00:00Z",
    });
    expect(rejected.antiTasteRefs.length).toBeGreaterThan(0);
    expect(rejected.antiTasteRefs.every((r) => r.valence === "anti-taste")).toBe(true);

    // Zero-CDN deterministic SVG stimulus contains no scripts or external URLs.
    const svg = renderStimulusSvg(pair.stimulusA);
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("<script");
    expect(svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, "")).not.toMatch(/https?:\/\//i);
  });
});
