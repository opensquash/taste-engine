import { compileTasteMarkdown } from "../graph/markdown.ts";
import type {
  CompiledArtifact,
  ExportOptions,
  LensName,
  PrivacyTier,
  TargetCompiler,
  TasteCardV1,
  TasteGraphV1,
} from "../schema/types.ts";
import {
  buildRedactionPolicy,
  projectGraphForTier,
  projectTasteCardForTier,
} from "../security/redact.ts";
import { agentContextCompiler } from "./agent-context.ts";
import { aiArtCompiler } from "./ai-art.ts";
import { mediaDiscoveryCompiler } from "./media-discovery.ts";
import { osThemeCompiler } from "./os-theme.ts";
import { publicCardCompiler } from "./public-card.ts";
import { uiDesignCompiler, webProfileCompiler } from "./ui-design.ts";
import { writingThoughtCompiler } from "./writing-thought.ts";

const fullCompiler: TargetCompiler = {
  lens: "full",
  defaultTier: "private-full",
  compile(graph: TasteGraphV1, card: TasteCardV1): CompiledArtifact {
    const mdDoc = compileTasteMarkdown(graph, card);
    return {
      lens: "full",
      tier: "private-full",
      files: {
        "TASTE.md": mdDoc.markdown,
        "taste-graph.v1.json": `${JSON.stringify(graph, null, 2)}\n`,
        "taste-card.v1.json": `${JSON.stringify(card, null, 2)}\n`,
      },
      metadata: {
        graphSha256: graph.integrity.canonicalSha256,
        estimatedTokens: mdDoc.estimatedTokens,
        worldviewIncluded: Boolean(graph.worldview),
        redactedFieldCount: 0,
      },
    };
  },
};

export const TARGET_COMPILERS: Readonly<Partial<Record<LensName, TargetCompiler>>> = {
  "os-theme": osThemeCompiler,
  "ui-design": uiDesignCompiler,
  "web-profile": webProfileCompiler,
  "ai-art": aiArtCompiler,
  "media-discovery": mediaDiscoveryCompiler,
  "writing-thought": writingThoughtCompiler,
  "agent-context": agentContextCompiler,
  "public-card": publicCardCompiler,
  full: fullCompiler,
};

export const AVAILABLE_LENSES: readonly LensName[] = [
  "os-theme",
  "ui-design",
  "web-profile",
  "ai-art",
  "media-discovery",
  "writing-thought",
  "agent-context",
  "public-card",
  "full",
];

export function isSupportedLens(value: string): value is LensName {
  return (AVAILABLE_LENSES as readonly string[]).includes(value);
}

/**
 * Compiles a TasteGraphV1 + TasteCardV1 through the deterministic three-tier privacy redaction gate
 * (`public-card < scoped-lens < private-full`) before handing the projected graph to any TargetCompiler.
 */
export function exportLensArtifact(
  graph: TasteGraphV1,
  card: TasteCardV1,
  opts: ExportOptions,
): CompiledArtifact {
  const compiler = TARGET_COMPILERS[opts.lens];
  if (!compiler) {
    throw new Error(
      opts.lens === "brand-kit"
        ? 'Lens "brand-kit" is reserved on TargetCompiler for v1.1; available v1.0 lenses: ' +
            AVAILABLE_LENSES.join(", ")
        : `Unknown lens "${opts.lens}". Available: ${AVAILABLE_LENSES.join(", ")}`,
    );
  }

  const targetTier: PrivacyTier = compiler.defaultTier;
  const policy = buildRedactionPolicy(targetTier, {
    includeWorldview: opts.includeWorldview,
    allowPublicWorldview: opts.allowPublicWorldview,
  });

  const projectedGraph = projectGraphForTier(graph, policy);
  const projectedCard = projectTasteCardForTier(card, policy);
  const compiled = compiler.compile(projectedGraph.graph, projectedCard, opts);

  return {
    ...compiled,
    tier: targetTier,
    metadata: {
      ...compiled.metadata,
      graphSha256: projectedGraph.graph.integrity.canonicalSha256,
      worldviewIncluded: projectedGraph.worldviewIncluded,
      redactedFieldCount: projectedGraph.redactedFieldCount,
    },
  };
}

export {
  agentContextCompiler,
  aiArtCompiler,
  mediaDiscoveryCompiler,
  osThemeCompiler,
  publicCardCompiler,
  uiDesignCompiler,
  webProfileCompiler,
  writingThoughtCompiler,
};
export { synthesizeOsTheme, type GeneratedOsTheme } from "./os-theme.ts";
export { renderTasteFingerprintSvg } from "./public-card.ts";
