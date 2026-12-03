import { estimateTokenCount } from "../graph/markdown.ts";
import type { CompiledArtifact, ExportOptions, TargetCompiler, TasteCardV1, TasteGraphV1 } from "../schema/types.ts";
import { escapeMarkdownInline } from "../security/sanitize.ts";

export const aiArtCompiler: TargetCompiler = {
  lens: "ai-art",
  defaultTier: "scoped-lens",
  compile(graph: TasteGraphV1, _card: TasteCardV1, _opts: ExportOptions): CompiledArtifact {
    const tokens = graph.taxonomy.visualTokens;
    const artClusters = graph.taxonomy.art?.topClusters.map((c) => c.name) ?? [];
    const filmClusters = graph.taxonomy.movies?.topClusters.map((c) => c.name) ?? [];
    const positiveAnchors = [...new Set([...artClusters, ...filmClusters])].slice(0, 12);

    const negativePromptAntiTaste = [
      ...new Set([
        ...(graph.taxonomy.art?.antiClusters.map((c) => c.name) ?? []),
        ...(graph.taxonomy.movies?.antiClusters.map((c) => c.name) ?? []),
        ...graph.sensibility.antiTasteRules
          .filter((r) => r.modality === "rorschach" || r.modality === "art" || r.modality === "movies")
          .map((r) => r.label.replace(/^Rejected Rorschach trait:\s*/i, "")),
      ]),
    ].slice(0, 14);

    if (negativePromptAntiTaste.length === 0) {
      negativePromptAntiTaste.push("glossy plastic render", "generic corporate vector slop", "over-saturated neon wash");
    }

    const craftAxis = graph.sensibility.axes.find((a) => a.id === "craft_vs_gloss");
    const lightingBias =
      tokens?.luminancePole === "void-dark"
        ? "high-contrast chiaroscuro, deep matte shadows, crisp specular edge"
        : tokens?.luminancePole === "warm-paper"
          ? "directional natural daylight, warm parchment tonal range"
          : "balanced architectural daylight, disciplined shadow falloff";
    const textureBias =
      tokens?.surfaceStyle === "analog-grain"
        ? "35mm silver-halide grain, tactile paper fiber, halftone dither"
        : tokens?.surfaceStyle === "hairline-wireframe"
          ? "drafting ink hairlines, uncoated archival paper, crisp geometry"
          : "matte anodized surfaces, restrained tactile finish";

    const jsonDoc = {
      schema: "taste-art-direction/1",
      project: graph.project,
      snapshotId: graph.snapshotId,
      tier: graph.tier,
      movementsAndLineage: positiveAnchors,
      lightingAndColorGrading: lightingBias,
      textureAndMaterialBias: textureBias,
      nonMonotonicCraftPreference: craftAxis?.nonMonotonicPeak ?? "none",
      negativePromptAntiTaste,
    };

    const md = [
      `# TASTE.art.md — ${escapeMarkdownInline(graph.project)}`,
      "",
      `- **Snapshot:** \`${graph.snapshotId}\` · \`tier=${graph.tier}\``,
      `- **Lighting & Color Grading:** ${lightingBias}`,
      `- **Texture & Material Bias:** ${textureBias}`,
      `- **Craft vs. Gloss Peak:** \`${craftAxis?.nonMonotonicPeak ?? "none"}\``,
      "",
      "## Positive Visual Anchors",
      "",
      ...(positiveAnchors.length > 0
        ? positiveAnchors.map((a) => `- ${escapeMarkdownInline(a)}`)
        : ["- Architectural restraint, crisp composition, intentional negative space"]),
      "",
      "## Negative Prompt / Anti-Taste Guardrails",
      "",
      ...negativePromptAntiTaste.map((n) => `- ${escapeMarkdownInline(n)}`),
      "",
    ].join("\n");

    const files: Record<string, string> = {
      "TASTE.art.md": md,
      "art-direction.json": `${JSON.stringify(jsonDoc, null, 2)}\n`,
    };

    return {
      lens: "ai-art",
      tier: graph.tier,
      files,
      metadata: {
        graphSha256: graph.integrity.canonicalSha256,
        estimatedTokens: estimateTokenCount(md),
        worldviewIncluded: Boolean(graph.worldview),
        redactedFieldCount: 0,
      },
    };
  },
};
