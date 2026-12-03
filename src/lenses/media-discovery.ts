import { estimateTokenCount } from "../graph/markdown.ts";
import type { CompiledArtifact, ExportOptions, TargetCompiler, TasteCardV1, TasteGraphV1 } from "../schema/types.ts";
import { escapeMarkdownInline } from "../security/sanitize.ts";

export const mediaDiscoveryCompiler: TargetCompiler = {
  lens: "media-discovery",
  defaultTier: "scoped-lens",
  compile(graph: TasteGraphV1, _card: TasteCardV1, _opts: ExportOptions): CompiledArtifact {
    const music = graph.taxonomy.music;
    const movies = graph.taxonomy.movies;
    const books = graph.taxonomy.books;

    const jsonDoc = {
      schema: "taste-media-signature/1",
      project: graph.project,
      snapshotId: graph.snapshotId,
      tier: graph.tier,
      music: music ?? null,
      movies: movies ?? null,
      books: books ?? null,
      antiTasteFilters: graph.sensibility.antiTasteRules
        .filter((r) => r.modality === "music" || r.modality === "movies" || r.modality === "books")
        .map((r) => ({ modality: r.modality, label: r.label, weight: r.weight })),
      frontierHypotheses: graph.sensibility.frontierCuriosities
        .filter((r) => r.modality === "music" || r.modality === "movies" || r.modality === "books")
        .map((r) => ({ modality: r.modality, label: r.label })),
    };

    const listOrNone = (xs: readonly string[]) =>
      xs.length > 0 ? xs.map((x) => `- ${escapeMarkdownInline(x)}`) : ["- None recorded."];

    const md = [
      `# TASTE.media.md — ${escapeMarkdownInline(graph.project)}`,
      "",
      `- **Snapshot:** \`${graph.snapshotId}\` · \`tier=${graph.tier}\``,
      "",
      "## Music Sub-Genres & Behavioral Anchors",
      ...listOrNone(music?.topClusters.map((c) => `${c.name} (n=${c.sampleSize})`) ?? []),
      "",
      "## Film Auteurs, Rewatches & Cinema Signatures",
      ...listOrNone(movies?.topClusters.map((c) => `${c.name} (n=${c.sampleSize})`) ?? []),
      "",
      "## Reading Structures & Motifs",
      ...listOrNone(books?.topClusters.map((c) => `${c.name} (n=${c.sampleSize})`) ?? []),
      "",
      "## Media Anti-Taste Filters (-)",
      ...listOrNone(jsonDoc.antiTasteFilters.map((a) => `[${a.modality}] ${a.label}`)),
      "",
    ].join("\n");

    const files: Record<string, string> = {
      "TASTE.media.md": md,
      "media-signature.json": `${JSON.stringify(jsonDoc, null, 2)}\n`,
    };

    return {
      lens: "media-discovery",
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
