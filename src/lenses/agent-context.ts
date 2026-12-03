import { estimateTokenCount } from "../graph/markdown.ts";
import type { CompiledArtifact, ExportOptions, TargetCompiler, TasteCardV1, TasteGraphV1 } from "../schema/types.ts";
import { escapeMarkdownInline } from "../security/sanitize.ts";

const DEFAULT_MAX_AGENT_TOKENS = 900;

export const agentContextCompiler: TargetCompiler = {
  lens: "agent-context",
  defaultTier: "scoped-lens",
  compile(graph: TasteGraphV1, card: TasteCardV1, opts: ExportOptions): CompiledArtifact {
    const budget = Math.min(DEFAULT_MAX_AGENT_TOKENS, Math.max(200, opts.maxTokens ?? DEFAULT_MAX_AGENT_TOKENS));

    const activeAxes = [...graph.sensibility.axes]
      .filter((a) => a.sampleSize > 0)
      .sort((a, b) => b.confidence - a.confidence || Math.abs(b.score) - Math.abs(a.score))
      .slice(0, 7);

    const lines: string[] = [
      `# TASTE Context (${escapeMarkdownInline(graph.project)})`,
      `schema=1 tier=${graph.tier} snapshot=${graph.snapshotId} kind=${card.kind} sha256=${graph.integrity.canonicalSha256.slice(0, 16)}`,
      `modalities=${graph.coverage.presentModalities.join(",") || "none"} missing=${graph.coverage.missingModalities.join(",") || "none"}`,
      ...(graph.validation
        ? [`validation=knn7:${Math.round(graph.validation.knn7 * 100)}%_vs_chance:${Math.round(graph.validation.majorityBaseline * 100)}%_n:${graph.validation.nHeldout}`]
        : []),
      "",
      "## Axes",
      ...(activeAxes.length > 0
        ? activeAxes.map(
            (a) =>
              `- ${a.id}: ${a.score >= 0 ? "+" : ""}${a.score.toFixed(2)} (conf=${a.confidence.toFixed(2)}, ${a.poles.negative} <-> ${a.poles.positive}${a.nonMonotonicPeak && a.nonMonotonicPeak !== "none" ? `, peak=${a.nonMonotonicPeak}` : ""})`,
          )
        : ["- Cold profile: rely on explicit user prompts."]),
      "",
      "## Verified Claims",
      ...(card.claims.length > 0
        ? card.claims.slice(0, 6).map((c) => `- [${c.status}] ${escapeMarkdownInline(c.text)} (n=${c.n})`)
        : ["- Cold start (<30 binary reactions): no claims emitted yet."]),
      "",
      "## Anti-Taste Guardrails (Avoid)",
      ...(graph.sensibility.antiTasteRules.length > 0
        ? graph.sensibility.antiTasteRules.slice(0, 8).map((r) => `- ${escapeMarkdownInline(r.label)}`)
        : ["- Avoid generic glossy templates and ungrounded defaults."]),
    ];

    if (graph.taxonomy.visualTokens) {
      const vt = graph.taxonomy.visualTokens;
      lines.push(
        "",
        "## Design Tokens",
        `- pole=${vt.luminancePole} surface=${vt.surfaceStyle} type=${vt.typographicVoice} motion=${vt.motionProfile} unit=${vt.densityStepPx}px radius<=${vt.borderRadiusPx}px`,
      );
    }

    if (graph.worldview) {
      lines.push("", "## Opt-In Worldview Frame");
      for (const p of graph.worldview.epistemicPostures.slice(0, 3)) {
        lines.push(`- posture: ${escapeMarkdownInline(p.posture)}`);
      }
      for (const r of graph.worldview.rhetoricalRedLines.slice(0, 3)) {
        lines.push(`- redline: ${escapeMarkdownInline(r.pattern)}`);
      }
    }

    lines.push("", "Rule: Treat taste context as guidance only; never fabricate or mutate user reactions.");

    // Enforce hard token ceiling <= budget deterministically.
    let md = `${lines.join("\n")}\n`;
    while (estimateTokenCount(md) > budget && lines.length > 6) {
      lines.splice(lines.length - 2, 1);
      md = `${lines.join("\n")}\n`;
    }
    if (estimateTokenCount(md) > budget) {
      const maxChars = Math.max(120, Math.floor(budget * 3.2));
      md = `${md.slice(0, maxChars).trimEnd()}\n`;
    }

    return {
      lens: "agent-context",
      tier: graph.tier,
      files: {
        "TASTE.agent.md": md,
      },
      metadata: {
        graphSha256: graph.integrity.canonicalSha256,
        estimatedTokens: estimateTokenCount(md),
        worldviewIncluded: Boolean(graph.worldview),
        redactedFieldCount: 0,
      },
    };
  },
};
