import { hslToHex } from "../engine/contrast.ts";
import { compileTasteMarkdown, estimateTokenCount } from "../graph/markdown.ts";
import type { CompiledArtifact, ExportOptions, TargetCompiler, TasteCardV1, TasteGraphV1 } from "../schema/types.ts";
import { escapeSvgText } from "../security/sanitize.ts";

/**
 * Pure geometric deterministic SVG Taste Fingerprint (zero scripts, zero external links, zero PII).
 */
export function renderTasteFingerprintSvg(graph: TasteGraphV1): string {
  const cx = 180;
  const cy = 180;
  const maxR = 122;
  const axes = graph.sensibility.axes;
  const count = Math.max(1, axes.length);
  const hue = graph.taxonomy.visualTokens?.accentHueDeg ?? 72;
  const accent = hslToHex(hue, 84, 52);

  const rings = [0.33, 0.66, 1.0].map(
    (f) =>
      `<circle cx="${cx}" cy="${cy}" r="${(maxR * f).toFixed(1)}" fill="none" stroke="#2A2A2A" stroke-width="1"/>`,
  );

  const spokes: string[] = [];
  const polygonPoints: string[] = [];
  const confidenceDots: string[] = [];
  const labels: string[] = [];

  for (let i = 0; i < count; i++) {
    const ax = axes[i]!;
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const ex = cx + cos * maxR;
    const ey = cy + sin * maxR;
    spokes.push(
      `<line x1="${cx}" y1="${cy}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}" stroke="#2A2A2A" stroke-width="1"/>`,
    );

    const normMag = 0.25 + ((ax.score + 1) / 2) * 0.72;
    const px = cx + cos * maxR * normMag;
    const py = cy + sin * maxR * normMag;
    polygonPoints.push(`${px.toFixed(1)},${py.toFixed(1)}`);

    const dotR = +(2.5 + ax.confidence * 3.5).toFixed(1);
    confidenceDots.push(
      `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${dotR}" fill="${accent}"/>`,
    );

    const lx = cx + cos * (maxR + 18);
    const ly = cy + sin * (maxR + 18) + 3;
    const anchor = Math.abs(cos) < 0.2 ? "middle" : cos > 0 ? "start" : "end";
    const shortName = ax.id.replace(/_/g, " ").slice(0, 14);
    labels.push(
      `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" fill="#A0A0A0" font-family="monospace" font-size="8">${escapeSvgText(shortName)}</text>`,
    );
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 390" width="360" height="390" role="img" aria-label="Taste Fingerprint for ${escapeSvgText(graph.project)}">`,
    `<rect width="360" height="390" fill="#0F0F0F"/>`,
    ...rings,
    ...spokes,
    `<polygon points="${polygonPoints.join(" ")}" fill="${accent}" fill-opacity="0.18" stroke="${accent}" stroke-width="2"/>`,
    ...confidenceDots,
    ...labels,
    `<text x="16" y="372" fill="#E5E5E5" font-family="monospace" font-size="10">${escapeSvgText(graph.project)} · ${escapeSvgText(graph.tier)} · ${graph.integrity.canonicalSha256.slice(0, 12)}</text>`,
    `</svg>`,
  ].join("\n");
}

export const publicCardCompiler: TargetCompiler = {
  lens: "public-card",
  defaultTier: "public-card",
  compile(graph: TasteGraphV1, card: TasteCardV1, _opts: ExportOptions): CompiledArtifact {
    const mdDoc = compileTasteMarkdown(graph, card);
    const svg = `${renderTasteFingerprintSvg(graph)}\n`;
    const files: Record<string, string> = {
      "TASTE.public.md": mdDoc.markdown,
      "taste-fingerprint.svg": svg,
      "taste-card.public.json": `${JSON.stringify(card, null, 2)}\n`,
    };
    return {
      lens: "public-card",
      tier: "public-card",
      files,
      metadata: {
        graphSha256: graph.integrity.canonicalSha256,
        estimatedTokens: estimateTokenCount(mdDoc.markdown),
        worldviewIncluded: Boolean(graph.worldview),
        redactedFieldCount: 0,
      },
    };
  },
};
