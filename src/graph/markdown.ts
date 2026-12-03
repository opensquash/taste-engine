import type { TasteCardV1, TasteGraphV1, TasteMarkdownDocument } from "../schema/types.ts";
import { escapeMarkdownInline } from "../security/sanitize.ts";

export function estimateTokenCount(text: string): number {
  const byChars = Math.ceil(text.length / 4);
  const byWords = Math.ceil(text.trim().split(/\s+/).filter(Boolean).length * 1.3);
  return Math.max(byChars, byWords);
}

/**
 * Compiles canonical human + machine TASTE.md with YAML frontmatter, held-out accuracy,
 * evidence-backed axes, anti-taste guardrails, honest coverage gaps, and optional worldview.
 */
export function compileTasteMarkdown(
  graph: TasteGraphV1,
  card: TasteCardV1,
): TasteMarkdownDocument {
  const heldoutAccuracy = graph.validation ? graph.validation.knn7 : null;
  const modsYaml = `[${graph.coverage.presentModalities.join(", ")}]`;

  const lines: string[] = [
    "---",
    "schemaVersion: 1",
    `tier: ${graph.tier}`,
    `project: ${graph.project}`,
    `snapshotId: ${graph.snapshotId}`,
    `generatedAt: ${graph.generatedAt}`,
    `modalities: ${modsYaml}`,
    `heldoutAccuracy: ${heldoutAccuracy === null ? "null" : heldoutAccuracy}`,
    `sha256: ${graph.integrity.canonicalSha256}`,
    "---",
    "",
    `# TASTE.md — ${escapeMarkdownInline(graph.project)} (\`${graph.tier}\`)`,
    "",
    "## 1. Signal Coverage & Empirical Validation",
    "",
    `- **Present modalities (${graph.coverage.presentModalities.length}/7):** ${graph.coverage.presentModalities.join(", ") || "none"}`,
    `- **Missing modalities:** ${graph.coverage.missingModalities.join(", ") || "none"}`,
    `- **Ledger basis:** ${card.based_on.items} items · ${card.based_on.reactions} reactions · kind=\`${card.kind}\` · Rorschach trials=${graph.provenance.rorschachTrialCount}`,
  ];

  if (graph.validation) {
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    lines.push(
      `- **Held-out accuracy (chronological 80/20, n=${graph.validation.nHeldout}):** kNN-7 **${pct(graph.validation.knn7)}** · centroid ${pct(graph.validation.centroid)} vs. majority baseline ${pct(graph.validation.majorityBaseline)} (lift ${graph.validation.liftOverChance >= 0 ? "+" : ""}${pct(graph.validation.liftOverChance)})`,
    );
  } else {
    lines.push("- **Held-out accuracy:** not yet computed (collect >= 20 binary verdicts)");
  }

  lines.push("", "## 2. Cross-Modal Sensibility Axes", "");
  lines.push("| Axis | Score | Confidence | n | Poles | Notes |");
  lines.push("|---|---:|---:|---:|---|---|");
  for (const ax of graph.sensibility.axes) {
    const note =
      ax.nonMonotonicPeak && ax.nonMonotonicPeak !== "none"
        ? `non-monotonic peak: ${ax.nonMonotonicPeak}`
        : ax.sampleSize === 0
          ? "no data"
          : ax.modalitiesContributing.join(", ");
    lines.push(
      `| ${ax.id} | ${ax.score >= 0 ? "+" : ""}${ax.score.toFixed(2)} | ${ax.confidence.toFixed(2)} | ${ax.sampleSize} | ${ax.poles.negative} <-> ${ax.poles.positive} | ${note} |`,
    );
  }

  lines.push("", "## 3. Evidence-Cited Claims (Miner)", "");
  if (card.claims.length === 0) {
    lines.push(`- *Cold snapshot (${card.based_on.reactions} reactions; >= 30 binary verdicts required before emitting claims).*`);
  } else {
    for (const cl of card.claims.slice(0, 12)) {
      const counterNote = cl.counter_evidence.length > 0 ? `, counter=${cl.counter_evidence.length}` : "";
      lines.push(`- **[${cl.status}]** ${escapeMarkdownInline(cl.text)} *(cites ${cl.evidence.length} reactions${counterNote})*`);
    }
  }

  const nonMonoAxes = card.axes.filter((a) => a.nonMonotonic);
  if (nonMonoAxes.length > 0) {
    lines.push("", "### Non-Monotonic Curves Detected", "");
    for (const ax of nonMonoAxes) {
      const detail = ax.bins.map((b) => `\`${b.range}\`: ${Math.round(b.yes_rate * 100)}% (n=${b.n})`).join(" · ");
      lines.push(`- **${escapeMarkdownInline(ax.name)}:** ${detail}`);
    }
  }

  lines.push("", "## 4. Explicit Anti-Taste & Rejection Boundaries (-)", "");
  if (graph.sensibility.antiTasteRules.length === 0) {
    lines.push("- None recorded yet.");
  } else {
    for (const anti of graph.sensibility.antiTasteRules.slice(0, 12)) {
      lines.push(`- [${anti.modality}] ${escapeMarkdownInline(anti.label)} (w=${anti.weight.toFixed(2)})`);
    }
  }

  lines.push("", "## 5. Frontier Curiosities (?) & Open Questions", "");
  const openItems = [
    ...card.open_questions,
    ...graph.sensibility.frontierCuriosities.slice(0, 6).map((f) => `[${f.modality}] ${f.label}`),
  ];
  if (openItems.length === 0) {
    lines.push("- None recorded.");
  } else {
    for (const q of openItems.slice(0, 10)) {
      lines.push(`- ${escapeMarkdownInline(q)}`);
    }
  }

  if (card.proposals.length > 0) {
    lines.push("", "## 6. Read-Only WCAG AA Ballot Proposals", "");
    for (const p of card.proposals) {
      lines.push(
        `- \`${p.token}\` (${p.kind}): \`${p.currentValue}\` -> \`${p.proposedValue}\` — ${escapeMarkdownInline(p.rationale)} *(AA ${p.aaCheck.proposedRatio}:1 >= ${p.aaCheck.threshold}:1, cites ${p.evidence.reactionIds.length} reactions)*`,
      );
    }
  }

  if (graph.worldview) {
    lines.push("", "## 7. Opt-In Ratified Worldview (Private-Full)", "");
    if (graph.worldview.epistemicPostures.length > 0) {
      lines.push(
        `- **Epistemic postures:** ${graph.worldview.epistemicPostures.map((p) => escapeMarkdownInline(p.posture)).join("; ")}`,
      );
    }
    if (graph.worldview.traditionsAndAnchors.length > 0) {
      lines.push(
        `- **Traditions & anchors:** ${graph.worldview.traditionsAndAnchors.map((t) => `${escapeMarkdownInline(t.tradition)} (${t.relationship})`).join("; ")}`,
      );
    }
    if (graph.worldview.ethicalCommitments.length > 0) {
      lines.push(
        `- **Ethical commitments:** ${graph.worldview.ethicalCommitments.map((e) => escapeMarkdownInline(e.commitment)).join("; ")}`,
      );
    }
    if (graph.worldview.rhetoricalRedLines.length > 0) {
      lines.push(
        `- **Rhetorical red lines:** ${graph.worldview.rhetoricalRedLines.map((r) => escapeMarkdownInline(r.pattern)).join("; ")}`,
      );
    }
    if (graph.worldview.productiveTensions.length > 0) {
      for (const pt of graph.worldview.productiveTensions) {
        lines.push(
          `- **Productive tension:** ${escapeMarkdownInline(pt.poleA)} <-> ${escapeMarkdownInline(pt.poleB)} — ${escapeMarkdownInline(pt.synthesisNote)}`,
        );
      }
    }
  }

  const markdown = `${lines.join("\n")}\n`;
  return {
    frontmatter: {
      schemaVersion: 1,
      tier: graph.tier,
      project: graph.project,
      generatedAt: graph.generatedAt,
      modalities: graph.coverage.presentModalities,
      heldoutAccuracy,
      sha256: graph.integrity.canonicalSha256,
    },
    markdown,
    estimatedTokens: estimateTokenCount(markdown),
  };
}
