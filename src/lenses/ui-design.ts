import { estimateTokenCount } from "../graph/markdown.ts";
import type { CompiledArtifact, ExportOptions, TargetCompiler, TasteCardV1, TasteGraphV1 } from "../schema/types.ts";
import { escapeMarkdownInline } from "../security/sanitize.ts";
import { synthesizeOsTheme } from "./os-theme.ts";

function compileUiSpec(lens: "ui-design" | "web-profile", graph: TasteGraphV1, card: TasteCardV1): CompiledArtifact {
  const osTheme = synthesizeOsTheme(graph, card);
  const tokens = graph.taxonomy.visualTokens;
  const antiLines = graph.sensibility.antiTasteRules
    .filter((r) => r.modality === "rorschach" || r.modality === "art" || r.modality === "bookmarks")
    .slice(0, 10)
    .map((r) => `- Avoid: ${escapeMarkdownInline(r.label)}`);

  const md = [
    `# TASTE.ui.md — ${escapeMarkdownInline(graph.project)} (\`${lens}\`)`,
    "",
    `- **Snapshot:** \`${graph.snapshotId}\` · \`tier=${graph.tier}\``,
    `- **Luminance pole:** \`${tokens?.luminancePole ?? "void-dark"}\` · **Surface:** \`${tokens?.surfaceStyle ?? "hairline-wireframe"}\``,
    `- **Typographic voice:** \`${tokens?.typographicVoice ?? "technical-mono"}\` · **Motion:** \`${tokens?.motionProfile ?? "instant-snap"}\``,
    `- **Grid rhythm:** unit \`${tokens?.densityStepPx ?? 4}px\` · max radius \`${tokens?.borderRadiusPx ?? 2}px\``,
    `- **WCAG AA contrast:** text \`${osTheme.wcagChecks.primaryTextRatio}:1\`, muted \`${osTheme.wcagChecks.mutedTextRatio}:1\`, accent \`${osTheme.wcagChecks.accentOnBgRatio}:1\`, chrome \`${osTheme.wcagChecks.chromeBorderRatio}:1\` (passes=${osTheme.wcagChecks.passesAa})`,
    "",
    "## UI Anti-Patterns (Derived From Rejections)",
    "",
    ...(antiLines.length > 0 ? antiLines : ["- Avoid generic glossy gradients and uncalibrated low-contrast chrome."]),
    "",
    "## WCAG AA Ballot Proposals (Read-Only)",
    "",
    ...(card.proposals.length > 0
      ? card.proposals.map(
          (p) => `- \`${p.token}\`: \`${p.currentValue}\` -> \`${p.proposedValue}\` (${escapeMarkdownInline(p.rationale)})`,
        )
      : ["- No ballot proposals yet (requires >= 30 binary reactions and >= 1 verified claim)."]),
    "",
  ].join("\n");

  const files: Record<string, string> = {
    "TASTE.ui.md": md,
    "tokens.css": osTheme.themeTokensCss,
    "tokens.json": osTheme.designPhysicsJson,
  };

  return {
    lens,
    tier: graph.tier,
    files,
    metadata: {
      graphSha256: graph.integrity.canonicalSha256,
      estimatedTokens: estimateTokenCount(md),
      worldviewIncluded: Boolean(graph.worldview),
      redactedFieldCount: 0,
    },
  };
}

export const uiDesignCompiler: TargetCompiler = {
  lens: "ui-design",
  defaultTier: "scoped-lens",
  compile(graph: TasteGraphV1, card: TasteCardV1, _opts: ExportOptions): CompiledArtifact {
    return compileUiSpec("ui-design", graph, card);
  },
};

export const webProfileCompiler: TargetCompiler = {
  lens: "web-profile",
  defaultTier: "scoped-lens",
  compile(graph: TasteGraphV1, card: TasteCardV1, _opts: ExportOptions): CompiledArtifact {
    return compileUiSpec("web-profile", graph, card);
  },
};
