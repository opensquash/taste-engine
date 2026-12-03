import type { WorldviewDeclaration } from "../schema/types.ts";
import { validateWorldviewDeclaration } from "../schema/validate.ts";
import { sanitizeUntrustedText } from "../security/sanitize.ts";

function sanitizeStringList(raw: unknown, maxLen = 160): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => sanitizeUntrustedText(String(item ?? ""), maxLen))
    .filter((res) => !res.suspicious && res.text.length > 0)
    .map((res) => res.text);
}

/**
 * Strictly opt-in, user-ratified worldview parser.
 * Rejects any YAML/object missing `ratifiedByUser: true` or `sensitivity: "private-full"`.
 * Worldview is NEVER passively inferred from passive archive scraping.
 */
export function parseRatifiedWorldviewYaml(yamlText: string): WorldviewDeclaration {
  const parsed = Bun.YAML.parse(yamlText);
  return ratifyWorldviewObject(parsed);
}

export function ratifyWorldviewObject(raw: unknown): WorldviewDeclaration {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Worldview declaration must be a YAML/JSON object");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.ratifiedByUser !== true) {
    throw new Error(
      "Worldview declarations require explicit `ratifiedByUser: true` (passive inference is prohibited)",
    );
  }
  if (obj.sensitivity !== "private-full") {
    throw new Error('Worldview declarations must explicitly declare `sensitivity: "private-full"`');
  }

  const epistemicPostures = Array.isArray(obj.epistemicPostures)
    ? obj.epistemicPostures
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => {
          const p = sanitizeUntrustedText(String(x.posture ?? ""), 140);
          const n = x.note ? sanitizeUntrustedText(String(x.note), 240) : null;
          return {
            posture: p.text,
            ...(n && n.text && !n.suspicious ? { note: n.text } : {}),
          };
        })
        .filter((x) => x.posture.length > 0)
    : [];

  const validRelationships = new Set([
    "practicing",
    "formative",
    "dialogue",
    "aesthetic-resonance",
    "custom",
  ]);
  const traditionsAndAnchors = Array.isArray(obj.traditionsAndAnchors)
    ? obj.traditionsAndAnchors
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => {
          const trad = sanitizeUntrustedText(String(x.tradition ?? ""), 140);
          const relRaw = String(x.relationship ?? "custom");
          const relationship = (validRelationships.has(relRaw) ? relRaw : "custom") as
            | "practicing"
            | "formative"
            | "dialogue"
            | "aesthetic-resonance"
            | "custom";
          const noteRes = x.note ? sanitizeUntrustedText(String(x.note), 240) : null;
          return {
            tradition: trad.text,
            relationship,
            anchorTexts: sanitizeStringList(x.anchorTexts, 140),
            ...(noteRes && noteRes.text && !noteRes.suspicious ? { note: noteRes.text } : {}),
          };
        })
        .filter((x) => x.tradition.length > 0)
    : [];

  const ethicalCommitments = Array.isArray(obj.ethicalCommitments)
    ? obj.ethicalCommitments
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => {
          const c = sanitizeUntrustedText(String(x.commitment ?? ""), 160);
          const expr = x.practicalExpression
            ? sanitizeUntrustedText(String(x.practicalExpression), 240)
            : null;
          return {
            commitment: c.text,
            ...(expr && expr.text && !expr.suspicious ? { practicalExpression: expr.text } : {}),
          };
        })
        .filter((x) => x.commitment.length > 0)
    : [];

  const rhetoricalRedLines = Array.isArray(obj.rhetoricalRedLines)
    ? obj.rhetoricalRedLines
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => {
          const pat = sanitizeUntrustedText(String(x.pattern ?? ""), 160);
          const reason = x.reason ? sanitizeUntrustedText(String(x.reason), 240) : null;
          return {
            pattern: pat.text,
            ...(reason && reason.text && !reason.suspicious ? { reason: reason.text } : {}),
          };
        })
        .filter((x) => x.pattern.length > 0)
    : [];

  const productiveTensions = Array.isArray(obj.productiveTensions)
    ? obj.productiveTensions
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
        .map((x) => ({
          poleA: sanitizeUntrustedText(String(x.poleA ?? ""), 120).text,
          poleB: sanitizeUntrustedText(String(x.poleB ?? ""), 120).text,
          synthesisNote: sanitizeUntrustedText(String(x.synthesisNote ?? ""), 240).text,
        }))
        .filter((x) => x.poleA.length > 0 && x.poleB.length > 0)
    : [];

  const decl: WorldviewDeclaration = {
    schemaVersion: 1,
    sensitivity: "private-full",
    ratifiedByUser: true,
    ratifiedAt:
      typeof obj.ratifiedAt === "string" && !Number.isNaN(Date.parse(obj.ratifiedAt))
        ? obj.ratifiedAt
        : new Date().toISOString(),
    epistemicPostures,
    traditionsAndAnchors,
    ethicalCommitments,
    rhetoricalRedLines,
    productiveTensions,
  };

  return validateWorldviewDeclaration(decl);
}
