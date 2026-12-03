import type {
  BallotProposal,
  MinerClaim,
  ReactionV2,
  TasteCardV1,
} from "../schema/types.ts";
import { contrastRatio, deriveInk, normalizeHex } from "./contrast.ts";

/**
 * Target-agnostic Design Token Document accepted by Ballot (compatible with W3C DTCG, CSS vars, or Base16/Base24).
 * Ballot NEVER mutates consumer files; it emits <= 5 read-only evidence-cited proposals with verified WCAG AA checks.
 */
export interface DesignTokenTarget {
  readonly consumer: string;
  readonly dark: {
    readonly bg: string;
    readonly surface: string;
    readonly text: string;
    readonly borderStrong: string;
    readonly accent: string;
    readonly onAccent: string;
  };
  readonly light: {
    readonly bg: string;
    readonly text: string;
    readonly accent: string;
  };
  readonly radiusMaxPx: number;
}

export const DEFAULT_NEUTRAL_TOKEN_TARGET: DesignTokenTarget = {
  consumer: "os-theme",
  dark: {
    bg: "#0F0F0F",
    surface: "#1A1A1A",
    text: "#E5E5E5",
    borderStrong: "#666666",
    accent: "#D4FA00",
    onAccent: "#0F0F0F",
  },
  light: {
    bg: "#F8F6F0",
    text: "#181818",
    accent: "#D4FA00",
  },
  radiusMaxPx: 2,
};

function round2(n: number): number {
  return +n.toFixed(2);
}

function selectEvidence(
  validClaims: readonly MinerClaim[],
  validReactionIds: ReadonlySet<string>,
  matcher: RegExp,
  fallbackIndex: number,
): { readonly claimIds: readonly string[]; readonly reactionIds: readonly string[]; readonly n: number } {
  const matched = validClaims.filter((cl) => matcher.test(`${cl.id} ${cl.text}`)).slice(0, 2);
  const chosen = matched.length > 0 ? matched : [validClaims[fallbackIndex % validClaims.length]!];
  const claimIds = [...new Set(chosen.map((c) => c.id))];
  const reactionIds = [
    ...new Set(chosen.flatMap((c) => c.evidence).filter((rid) => validReactionIds.has(rid))),
  ];
  return { claimIds, reactionIds, n: reactionIds.length };
}

export function assertValidBallotProposals(
  proposals: readonly BallotProposal[],
  validClaimIds: ReadonlySet<string>,
  validReactionIds: ReadonlySet<string>,
): void {
  if (proposals.length > 5) {
    throw new Error(`Ballot emitted ${proposals.length} proposals; maximum allowed is 5`);
  }
  for (const p of proposals) {
    if (p.status !== "ballot") throw new Error(`Proposal ${p.token} must have status "ballot"`);
    if (p.evidence.claimIds.length < 1) throw new Error(`Proposal ${p.token} requires >= 1 claimId`);
    for (const cid of p.evidence.claimIds) {
      if (!validClaimIds.has(cid)) throw new Error(`Proposal ${p.token} cites unknown claimId ${cid}`);
    }
    if (p.evidence.reactionIds.length < 3) {
      throw new Error(`Proposal ${p.token} requires >= 3 unique reactionIds`);
    }
    for (const rid of p.evidence.reactionIds) {
      if (!validReactionIds.has(rid)) throw new Error(`Proposal ${p.token} cites unknown reactionId ${rid}`);
    }
    const minReq = p.aaCheck.role === "text" ? 4.5 : 3.0;
    if (p.aaCheck.threshold < minReq) {
      throw new Error(`Proposal ${p.token} lowered WCAG AA threshold (${p.aaCheck.threshold} < ${minReq})`);
    }
    if (p.aaCheck.proposedRatio < p.aaCheck.threshold || p.aaCheck.passesAa !== true) {
      throw new Error(`Proposal ${p.token} fails WCAG AA (${p.aaCheck.proposedRatio} < ${p.aaCheck.threshold})`);
    }
  }
}

/**
 * Emits <= 5 read-only evidence-cited WCAG AA token proposals from a compiled TasteCardV1.
 * Never mutates any file on disk.
 */
export function generateBallotProposals(
  card: TasteCardV1,
  projectReactions: readonly ReactionV2[],
  target: DesignTokenTarget = DEFAULT_NEUTRAL_TOKEN_TARGET,
): readonly BallotProposal[] {
  const validReactionIds = new Set(
    projectReactions
      .filter((r) => r.project === card.project && !r.excluded)
      .map((r) => r.id),
  );

  const validClaims = [...card.claims]
    .filter((cl) => new Set(cl.evidence.filter((rid) => validReactionIds.has(rid))).size >= 3)
    .sort((a, b) => b.n - a.n || b.strength - a.strength || a.id.localeCompare(b.id));

  if (validClaims.length === 0 || validReactionIds.size < 3) {
    return [];
  }

  const validClaimIds = new Set(validClaims.map((c) => c.id));
  const candidates: BallotProposal[] = [];

  // 1. Light-mode accent ink contrast (>= 4.5:1 AA text)
  const lightAccent = normalizeHex(target.light.accent);
  const lightBg = normalizeHex(target.light.bg);
  const rawLightAccentRatio = contrastRatio(lightAccent, lightBg);
  const derivedLightInk = deriveInk(lightAccent, lightBg, 4.5);
  const derivedLightRatio = contrastRatio(derivedLightInk, lightBg);
  candidates.push({
    status: "ballot",
    consumer: target.consumer,
    kind: rawLightAccentRatio < 4.5 ? "change" : "affirmation",
    token: "color.light.accentInk",
    currentValue: lightAccent,
    proposedValue: derivedLightInk,
    rationale:
      rawLightAccentRatio < 4.5
        ? `Walk light-mode accent ink from ${lightAccent} (${round2(rawLightAccentRatio)}:1) to ${derivedLightInk} (${round2(derivedLightRatio)}:1 >= 4.5:1 AA) against ${lightBg}.`
        : `Affirm light-mode accent ink ${derivedLightInk} (${round2(derivedLightRatio)}:1 >= 4.5:1 AA) on ${lightBg}.`,
    evidence: selectEvidence(validClaims, validReactionIds, /contrast|light|paper|ink|editorial|serif|print/i, 0),
    aaCheck: {
      fg: derivedLightInk,
      bg: lightBg,
      mode: "light",
      role: "text",
      threshold: 4.5,
      currentRatio: round2(rawLightAccentRatio),
      proposedRatio: round2(derivedLightRatio),
      passesAa: true,
    },
  });

  // 2. Dark-mode primary text contrast (>= 4.5:1 AA text)
  const darkBg = normalizeHex(target.dark.bg);
  const darkText = normalizeHex(target.dark.text);
  const curDarkTextRatio = contrastRatio(darkText, darkBg);
  const propDarkText = deriveInk(darkText, darkBg, 4.5);
  const propDarkTextRatio = contrastRatio(propDarkText, darkBg);
  candidates.push({
    status: "ballot",
    consumer: target.consumer,
    kind: curDarkTextRatio < 4.5 ? "change" : "affirmation",
    token: "color.dark.textPrimary",
    currentValue: darkText,
    proposedValue: propDarkText,
    rationale:
      curDarkTextRatio < 4.5
        ? `Raise dark primary text contrast from ${darkText} (${round2(curDarkTextRatio)}:1) to ${propDarkText} (${round2(propDarkTextRatio)}:1 >= 4.5:1 AA) on ${darkBg}.`
        : `Affirm dark primary text ${propDarkText} on ${darkBg} (${round2(propDarkTextRatio)}:1 >= 4.5:1 AA).`,
    evidence: selectEvidence(validClaims, validReactionIds, /dark|void|minimal|monochrome|grain|quiet|text/i, 1),
    aaCheck: {
      fg: propDarkText,
      bg: darkBg,
      mode: "dark",
      role: "text",
      threshold: 4.5,
      currentRatio: round2(curDarkTextRatio),
      proposedRatio: round2(propDarkTextRatio),
      passesAa: true,
    },
  });

  // 3. Dark-mode chrome/border frame contrast + corner radius ceiling (>= 3.0:1 AA chrome)
  const curBorder = normalizeHex(target.dark.borderStrong);
  const curBorderRatio = contrastRatio(curBorder, darkBg);
  const propBorder = deriveInk(curBorder, darkBg, 3.0);
  const propBorderRatio = contrastRatio(propBorder, darkBg);
  candidates.push({
    status: "ballot",
    consumer: target.consumer,
    kind: curBorderRatio < 3.0 ? "change" : "affirmation",
    token: "border.dark.strong",
    currentValue: `${curBorder} (radius<=${target.radiusMaxPx}px)`,
    proposedValue: `${propBorder} (radius<=${target.radiusMaxPx}px)`,
    rationale:
      curBorderRatio < 3.0
        ? `Lift structural chrome border from ${curBorder} (${round2(curBorderRatio)}:1) to ${propBorder} (${round2(propBorderRatio)}:1 >= 3.0:1 AA chrome) with corner ceiling ${target.radiusMaxPx}px.`
        : `Affirm structural chrome border ${propBorder} (${round2(propBorderRatio)}:1 >= 3.0:1 AA chrome) with corner ceiling ${target.radiusMaxPx}px.`,
    evidence: selectEvidence(validClaims, validReactionIds, /brutalist|grid|swiss|sharp|crafted|glossy|border|dense/i, 2),
    aaCheck: {
      fg: propBorder,
      bg: darkBg,
      mode: "dark",
      role: "chrome",
      threshold: 3.0,
      currentRatio: round2(curBorderRatio),
      proposedRatio: round2(propBorderRatio),
      passesAa: true,
    },
  });

  // 4. On-accent foreground legibility (>= 4.5:1 AA text)
  const darkAccent = normalizeHex(target.dark.accent);
  const curOnAccent = normalizeHex(target.dark.onAccent);
  const curOnAccentRatio = contrastRatio(curOnAccent, darkAccent);
  const propOnAccent = deriveInk(curOnAccent, darkAccent, 4.5);
  const propOnAccentRatio = contrastRatio(propOnAccent, darkAccent);
  candidates.push({
    status: "ballot",
    consumer: target.consumer,
    kind: curOnAccentRatio < 4.5 ? "change" : "affirmation",
    token: "color.accent.onAccent",
    currentValue: curOnAccent,
    proposedValue: propOnAccent,
    rationale:
      curOnAccentRatio < 4.5
        ? `Adjust on-accent foreground from ${curOnAccent} (${round2(curOnAccentRatio)}:1) to ${propOnAccent} (${round2(propOnAccentRatio)}:1 >= 4.5:1 AA) over ${darkAccent}.`
        : `Affirm on-accent foreground ${propOnAccent} over ${darkAccent} (${round2(propOnAccentRatio)}:1 >= 4.5:1 AA).`,
    evidence: selectEvidence(validClaims, validReactionIds, /mono|terminal|accent|code|technical|contrast/i, 3),
    aaCheck: {
      fg: propOnAccent,
      bg: darkAccent,
      mode: "dark",
      role: "text",
      threshold: 4.5,
      currentRatio: round2(curOnAccentRatio),
      proposedRatio: round2(propOnAccentRatio),
      passesAa: true,
    },
  });

  const proposals = candidates
    .sort((a, b) => b.evidence.n - a.evidence.n || a.token.localeCompare(b.token))
    .slice(0, 5);

  assertValidBallotProposals(proposals, validClaimIds, validReactionIds);
  return proposals;
}
