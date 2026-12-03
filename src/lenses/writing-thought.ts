import { estimateTokenCount } from "../graph/markdown.ts";
import type { CompiledArtifact, ExportOptions, TargetCompiler, TasteCardV1, TasteGraphV1 } from "../schema/types.ts";
import { escapeMarkdownInline } from "../security/sanitize.ts";

export const writingThoughtCompiler: TargetCompiler = {
  lens: "writing-thought",
  defaultTier: "scoped-lens",
  compile(graph: TasteGraphV1, card: TasteCardV1, _opts: ExportOptions): CompiledArtifact {
    const books = graph.taxonomy.books;
    const bookmarks = graph.taxonomy.bookmarks;
    const redLines = [
      ...(graph.worldview?.rhetoricalRedLines.map((r) => r.pattern) ?? []),
      ...graph.sensibility.antiTasteRules
        .filter((r) => r.modality === "books" || r.modality === "bookmarks")
        .map((r) => r.label),
    ].slice(0, 12);

    const jsonDoc = {
      schema: "taste-writing-profile/1",
      project: graph.project,
      snapshotId: graph.snapshotId,
      tier: graph.tier,
      intellectualClusters: [
        ...(books?.topClusters.map((c) => c.name) ?? []),
        ...(bookmarks?.topClusters.map((c) => c.name) ?? []),
      ].slice(0, 12),
      vocabulary: card.vocabulary,
      rhetoricalRedLines: redLines,
      ...(graph.worldview
        ? {
            worldviewFrame: {
              epistemicPostures: graph.worldview.epistemicPostures,
              ethicalCommitments: graph.worldview.ethicalCommitments,
              productiveTensions: graph.worldview.productiveTensions,
            },
          }
        : {}),
    };

    const lines: string[] = [
      `# TASTE.writing.md — ${escapeMarkdownInline(graph.project)}`,
      "",
      `- **Snapshot:** \`${graph.snapshotId}\` · \`tier=${graph.tier}\` · \`worldview=${Boolean(graph.worldview)}\``,
      "",
      "## Intellectual & Structural Anchors",
      "",
      ...(jsonDoc.intellectualClusters.length > 0
        ? jsonDoc.intellectualClusters.map((c) => `- ${escapeMarkdownInline(c)}`)
        : ["- Direct, high-signal technical and essayistic prose"]),
      "",
      "## Tone & Rhetorical Red Lines (-)",
      "",
      ...(redLines.length > 0
        ? redLines.map((r) => `- Avoid: ${escapeMarkdownInline(r)}`)
        : ["- Avoid corporate euphemism, filler preamble, and hollow hype."]),
    ];

    if (graph.worldview) {
      lines.push("", "## Opt-In Ratified Philosophical & Ethical Frame", "");
      for (const p of graph.worldview.epistemicPostures) {
        lines.push(`- **Epistemic posture:** ${escapeMarkdownInline(p.posture)}`);
      }
      for (const t of graph.worldview.productiveTensions) {
        lines.push(
          `- **Productive tension:** ${escapeMarkdownInline(t.poleA)} <-> ${escapeMarkdownInline(t.poleB)} (${escapeMarkdownInline(t.synthesisNote)})`,
        );
      }
    }

    const md = `${lines.join("\n")}\n`;
    const files: Record<string, string> = {
      "TASTE.writing.md": md,
      "writing-profile.json": `${JSON.stringify(jsonDoc, null, 2)}\n`,
    };

    return {
      lens: "writing-thought",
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
