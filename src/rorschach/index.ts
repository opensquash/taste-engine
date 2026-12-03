export {
  createInitialPosterior,
  latencyWeight,
  posteriorConfidence,
  posteriorScore,
  projectRorschachToAxisSignals,
  replayRorschachTrials,
  selectNextStimulusPair,
  SIGMA_SQ_FLOOR,
  SIGMA_SQ_INIT,
  updateRorschachPosterior,
  type RorschachPosterior,
} from "./inference.ts";
export {
  generateStimulusPair,
  renderStimulusSvg,
  type StimulusPair,
} from "./stimuli.ts";
