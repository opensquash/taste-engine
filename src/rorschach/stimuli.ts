import {
  ALL_RORSCHACH_DIMENSIONS,
  type RorschachDimension,
  type StimulusSpec,
} from "../schema/types.ts";
import { escapeSvgText } from "../security/sanitize.ts";

/** Mulberry32 deterministic PRNG for zero-copyright generative stimuli. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface StimulusPair {
  readonly dimension: RorschachDimension;
  readonly stimulusA: StimulusSpec;
  readonly stimulusB: StimulusSpec;
}

const DIMENSION_PAIRS: Readonly<
  Record<
    RorschachDimension,
    {
      readonly negativeLabel: string;
      readonly positiveLabel: string;
      readonly negativeTags: readonly string[];
      readonly positiveTags: readonly string[];
    }
  >
> = {
  spatial_density: {
    negativeLabel: "Gallery Whitespace Layout",
    positiveLabel: "Cockpit Data-Dense Grid",
    negativeTags: ["gallery-whitespace", "airy-margins", "minimal-chrome"],
    positiveTags: ["cockpit-density", "tabular-grid", "tight-rhythm"],
  },
  chromatic_tension: {
    negativeLabel: "Soft Diffused Pastel",
    positiveLabel: "Razor Void-Dark Accent",
    negativeTags: ["soft-diffused", "low-contrast", "pastel-wash"],
    positiveTags: ["void-dark", "high-contrast", "razor-accent"],
  },
  surface_tactility: {
    negativeLabel: "Tactile Halftone & Grain",
    positiveLabel: "Smooth Translucent Glass",
    negativeTags: ["analog-grain", "halftone-dither", "hairline-1px"],
    positiveTags: ["frosted-glass", "soft-blur", "smooth-elevation"],
  },
  typographic_voice: {
    negativeLabel: "Literary Editorial Serif",
    positiveLabel: "Technical Monospace Grid",
    negativeTags: ["literary-serif", "bookish-measure", "editorial-print"],
    positiveTags: ["technical-mono", "tabular-numerals", "console-clarity"],
  },
  motion_physics: {
    negativeLabel: "Quiet Zero-Motion Stillness",
    positiveLabel: "Instant Snappy Micro-Step",
    negativeTags: ["quiet-stillness", "contemplative-transition", "slow-fade"],
    positiveTags: ["instant-snap", "crisp-state-change", "zero-bounce"],
  },
  polish_curve: {
    negativeLabel: "Raw Unfinished Wireframe",
    positiveLabel: "Glossy Commercial Gradient",
    negativeTags: ["raw-wireframe", "unpolished-rough", "exposed-seams"],
    positiveTags: ["glossy-commercial", "purple-blue-saas-gradient", "rounded-pill-chrome"],
  },
  symmetry_vs_tension: {
    negativeLabel: "Classical Bilateral Symmetry",
    positiveLabel: "Asymmetric Constructivist Tension",
    negativeTags: ["classical-symmetry", "centered-balance", "axial-calm"],
    positiveTags: ["asymmetric-tension", "off-axis-grid", "constructivist-cut"],
  },
};

export function generateStimulusPair(
  dimension: RorschachDimension,
  seed: number,
  opts: { readonly includeCraftedMid?: boolean } = {},
): StimulusPair {
  const meta = DIMENSION_PAIRS[dimension];
  const baseFeaturesA: Record<string, number> = {};
  const baseFeaturesB: Record<string, number> = {};
  for (const d of ALL_RORSCHACH_DIMENSIONS) {
    baseFeaturesA[d] = 0;
    baseFeaturesB[d] = 0;
  }

  if (dimension === "polish_curve" && opts.includeCraftedMid) {
    const compareWithRaw = seed % 2 === 0;
    baseFeaturesA[dimension] = 0.0;
    baseFeaturesB[dimension] = compareWithRaw ? -0.9 : 0.9;
    return {
      dimension,
      stimulusA: {
        stimulusId: `stim-${dimension}-crafted-${seed}`,
        dimension,
        seed,
        features: baseFeaturesA,
        traitTags: ["crafted-restraint", "hairline-1px", "intentional-grid"],
        polishBin: "crafted",
        label: "Crafted Restrained Specimen",
      },
      stimulusB: {
        stimulusId: `stim-${dimension}-${compareWithRaw ? "raw" : "glossy"}-${seed}`,
        dimension,
        seed: seed + 1,
        features: baseFeaturesB,
        traitTags: compareWithRaw ? meta.negativeTags : meta.positiveTags,
        polishBin: compareWithRaw ? "raw" : "glossy",
        label: compareWithRaw ? meta.negativeLabel : meta.positiveLabel,
      },
    };
  }

  const flip = seed % 2 === 1;
  const negVal = -0.9;
  const posVal = 0.9;

  baseFeaturesA[dimension] = flip ? posVal : negVal;
  baseFeaturesB[dimension] = flip ? negVal : posVal;

  const negSpec: StimulusSpec = {
    stimulusId: `stim-${dimension}-neg-${seed}`,
    dimension,
    seed,
    features: flip ? baseFeaturesB : baseFeaturesA,
    traitTags: meta.negativeTags,
    ...(dimension === "polish_curve" ? { polishBin: "raw" as const } : {}),
    label: meta.negativeLabel,
  };
  const posSpec: StimulusSpec = {
    stimulusId: `stim-${dimension}-pos-${seed}`,
    dimension,
    seed: seed + 1,
    features: flip ? baseFeaturesA : baseFeaturesB,
    traitTags: meta.positiveTags,
    ...(dimension === "polish_curve" ? { polishBin: "glossy" as const } : {}),
    label: meta.positiveLabel,
  };

  return {
    dimension,
    stimulusA: flip ? posSpec : negSpec,
    stimulusB: flip ? negSpec : posSpec,
  };
}

/**
 * Pure zero-CDN deterministic SVG micro-stimulus renderer (no scripts, no external assets).
 */
export function renderStimulusSvg(spec: StimulusSpec): string {
  const rng = mulberry32(spec.seed + 17);
  const val = spec.features[spec.dimension] ?? 0;
  const dark = spec.dimension === "chromatic_tension" ? val > 0 : spec.polishBin !== "glossy";
  const bg = dark ? "#0F0F0F" : spec.polishBin === "glossy" ? "#2E1065" : "#F5F1E6";
  const fg = dark ? "#E6E6E6" : spec.polishBin === "glossy" ? "#F0ABFC" : "#181818";
  const accent =
    spec.polishBin === "glossy"
      ? "#A855F7"
      : spec.dimension === "chromatic_tension" && val < 0
        ? "#9CA3AF"
        : "#D4FA00";

  const shapes: string[] = [];

  if (spec.dimension === "spatial_density") {
    const cols = val > 0 ? 6 : 2;
    const rows = val > 0 ? 4 : 2;
    const pad = val > 0 ? 12 : 44;
    const gap = val > 0 ? 6 : 24;
    const cellW = (320 - pad * 2 - gap * (cols - 1)) / cols;
    const cellH = (200 - pad * 2 - gap * (rows - 1)) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = +(pad + c * (cellW + gap)).toFixed(1);
        const y = +(pad + r * (cellH + gap)).toFixed(1);
        const fill = r === 0 && c === 0 ? accent : "none";
        shapes.push(
          `<rect x="${x}" y="${y}" width="${cellW.toFixed(1)}" height="${cellH.toFixed(1)}" fill="${fill}" stroke="${fg}" stroke-width="1"/>`,
        );
      }
    }
  } else if (spec.dimension === "surface_tactility") {
    if (val < 0) {
      // Deterministic halftone/dither dot matrix
      for (let y = 24; y <= 176; y += 12) {
        for (let x = 24; x <= 296; x += 12) {
          const rad = +(1 + rng() * 3.2).toFixed(1);
          shapes.push(`<circle cx="${x}" cy="${y}" r="${rad}" fill="${rng() > 0.85 ? accent : fg}" opacity="0.85"/>`);
        }
      }
    } else {
      // Layered smooth translucent slabs
      shapes.push(`<rect x="44" y="34" width="160" height="106" rx="18" fill="${fg}" opacity="0.16"/>`);
      shapes.push(`<rect x="110" y="64" width="166" height="106" rx="18" fill="${accent}" opacity="0.22"/>`);
      shapes.push(`<rect x="78" y="48" width="164" height="104" rx="18" fill="${fg}" opacity="0.12" stroke="${fg}" stroke-opacity="0.35"/>`);
    }
  } else if (spec.dimension === "typographic_voice") {
    const family = val > 0 ? "monospace" : "Georgia, serif";
    const tracking = val > 0 ? "0.08em" : "0.01em";
    shapes.push(`<text x="28" y="76" fill="${fg}" font-family="${family}" font-size="24" letter-spacing="${tracking}">Aa 0149</text>`);
    shapes.push(`<line x1="28" y1="92" x2="292" y2="92" stroke="${accent}" stroke-width="1.5"/>`);
    shapes.push(`<text x="28" y="122" fill="${fg}" font-family="${family}" font-size="12" opacity="0.8">PROPORTION · CADENCE · CLARITY</text>`);
    shapes.push(`<text x="28" y="146" fill="${fg}" font-family="${family}" font-size="11" opacity="0.6">MEASURE 62CH / LINE 1.5</text>`);
  } else if (spec.dimension === "symmetry_vs_tension") {
    if (val < 0) {
      // Bilateral symmetric inkblot composition
      for (let i = 0; i < 6; i++) {
        const w = 18 + Math.round(rng() * 52);
        const h = 16 + Math.round(rng() * 28);
        const y = 26 + i * 24;
        const fill = i === 2 ? accent : fg;
        shapes.push(`<rect x="${160 - w}" y="${y}" width="${w}" height="${h}" fill="${fill}" opacity="0.82"/>`);
        shapes.push(`<rect x="160" y="${y}" width="${w}" height="${h}" fill="${fill}" opacity="0.82"/>`);
      }
    } else {
      // Constructivist asymmetric tension
      shapes.push(`<polygon points="24,174 142,26 178,44 68,174" fill="${fg}" opacity="0.9"/>`);
      shapes.push(`<rect x="184" y="28" width="108" height="22" fill="${accent}"/>`);
      shapes.push(`<rect x="218" y="64" width="74" height="106" fill="none" stroke="${fg}" stroke-width="2"/>`);
      shapes.push(`<circle cx="116" cy="142" r="24" fill="${accent}" opacity="0.85"/>`);
    }
  } else if (spec.dimension === "polish_curve") {
    if (spec.polishBin === "raw") {
      shapes.push(`<rect x="28" y="26" width="264" height="148" fill="none" stroke="${fg}" stroke-dasharray="5 4" stroke-width="1.5"/>`);
      shapes.push(`<line x1="28" y1="26" x2="292" y2="174" stroke="${fg}" stroke-opacity="0.45"/>`);
      shapes.push(`<line x1="292" y1="26" x2="28" y2="174" stroke="${fg}" stroke-opacity="0.45"/>`);
    } else if (spec.polishBin === "crafted") {
      shapes.push(`<rect x="24" y="24" width="272" height="152" fill="none" stroke="${fg}" stroke-width="1.5"/>`);
      shapes.push(`<rect x="36" y="36" width="110" height="128" fill="none" stroke="${fg}" stroke-width="1"/>`);
      shapes.push(`<rect x="158" y="36" width="126" height="58" fill="${accent}"/>`);
      shapes.push(`<rect x="158" y="104" width="126" height="60" fill="none" stroke="${fg}" stroke-width="1"/>`);
    } else {
      shapes.push(`<defs><linearGradient id="g${spec.seed}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6366F1"/><stop offset="100%" stop-color="#EC4899"/></linearGradient></defs>`);
      shapes.push(`<rect x="34" y="28" width="252" height="144" rx="28" fill="url(#g${spec.seed})"/>`);
      shapes.push(`<rect x="64" y="76" width="192" height="44" rx="22" fill="#FFFFFF" opacity="0.28"/>`);
    }
  } else {
    // Chromatic tension & motion physics stepped frames
    const steps = spec.dimension === "motion_physics" && val > 0 ? 7 : 4;
    for (let i = 0; i < steps; i++) {
      const x = 28 + i * Math.floor(240 / steps);
      const w = Math.max(14, Math.floor(210 / steps));
      const fill = i === steps - 1 ? accent : fg;
      const opacity = +(0.25 + (i / steps) * 0.75).toFixed(2);
      shapes.push(`<rect x="${x}" y="${44 + i * 10}" width="${w}" height="${112 - i * 10}" fill="${fill}" opacity="${opacity}"/>`);
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="320" height="200" role="img" aria-label="${escapeSvgText(spec.label)}">`,
    `<rect width="320" height="200" fill="${bg}"/>`,
    ...shapes,
    `<text x="12" y="191" fill="${fg}" font-family="monospace" font-size="9" opacity="0.7">${escapeSvgText(spec.label)}</text>`,
    `</svg>`,
  ].join("");
}
