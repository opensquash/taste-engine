import {
  ALL_SIGNAL_MODALITIES,
  type ItemV2,
  type LedgerModality,
  type PrivacyTier,
  type ProjectV2,
  type ReactionV2,
  type SignalModalityId,
  type TasteCardV1,
  type TasteGraphV1,
  type WorldviewDeclaration,
} from "./types.ts";

export const PROJECT_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const REACTION_ID_RE = /^r-[0-9a-f]{16}$/;
export const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

const VALID_LEDGER_MODALITIES = new Set<string>([
  "image",
  "audio",
  "video",
  "text",
  "web",
  "object",
  "place",
  "other",
]);

const VALID_SIGNAL_MODALITIES = new Set<string>(ALL_SIGNAL_MODALITIES);
const VALID_PRIVACY_TIERS = new Set<string>(["public-card", "scoped-lens", "private-full"]);

export function assertValidProjectSlug(slug: string): void {
  if (!PROJECT_SLUG_RE.test(slug)) {
    throw new Error(`Invalid project slug "${slug}": must match ${PROJECT_SLUG_RE.source}`);
  }
}

export function isValidLedgerModality(value: string): value is LedgerModality {
  return VALID_LEDGER_MODALITIES.has(value);
}

export function isValidSignalModality(value: string): value is SignalModalityId {
  return VALID_SIGNAL_MODALITIES.has(value);
}

export function isValidPrivacyTier(value: string): value is PrivacyTier {
  return VALID_PRIVACY_TIERS.has(value);
}

export function validateProjectV2(project: ProjectV2): string[] {
  const errors: string[] = [];
  if (!PROJECT_SLUG_RE.test(project.id)) errors.push(`Invalid project.id: ${project.id}`);
  if (!project.name.trim()) errors.push("project.name must be non-empty");
  for (const m of project.modalities) {
    if (!isValidLedgerModality(m)) errors.push(`Invalid project modality: ${String(m)}`);
  }
  if (!project.created_at || Number.isNaN(Date.parse(project.created_at))) {
    errors.push("Invalid project.created_at ISO timestamp");
  }
  return errors;
}

export function validateItemV2(item: ItemV2): string[] {
  const errors: string[] = [];
  if (!item.id || item.id.length > 128) errors.push("Invalid item.id");
  if (!isValidLedgerModality(item.modality)) errors.push(`Invalid item.modality: ${String(item.modality)}`);
  if (!isValidSignalModality(item.signalDomain)) errors.push(`Invalid item.signalDomain: ${String(item.signalDomain)}`);
  if (!item.source.trim()) errors.push("item.source must be non-empty");
  if (!Array.isArray(item.projects) || item.projects.length === 0) {
    errors.push("item.projects must have at least one project slug");
  } else {
    for (const p of item.projects) {
      if (!PROJECT_SLUG_RE.test(p)) errors.push(`Invalid item project slug: ${p}`);
    }
  }
  if (!item.added_at || Number.isNaN(Date.parse(item.added_at))) {
    errors.push("Invalid item.added_at ISO timestamp");
  }
  return errors;
}

export function validateReactionV2(reaction: ReactionV2): string[] {
  const errors: string[] = [];
  if (!REACTION_ID_RE.test(reaction.id)) errors.push(`Invalid reaction.id: ${reaction.id}`);
  if (!reaction.item_id.trim()) errors.push("reaction.item_id must be non-empty");
  if (!PROJECT_SLUG_RE.test(reaction.project)) errors.push(`Invalid reaction.project: ${reaction.project}`);
  if (!reaction.session.trim()) errors.push("reaction.session must be non-empty");
  if (!reaction.ts || Number.isNaN(Date.parse(reaction.ts))) errors.push("Invalid reaction.ts ISO timestamp");
  if (
    reaction.verdict !== null &&
    reaction.verdict !== "y" &&
    reaction.verdict !== "n" &&
    reaction.verdict !== "m"
  ) {
    errors.push(`Invalid reaction.verdict: ${String(reaction.verdict)}`);
  }
  if (reaction.dwell_ms != null && (!Number.isFinite(reaction.dwell_ms) || reaction.dwell_ms < 0)) {
    errors.push("reaction.dwell_ms must be >= 0");
  }
  return errors;
}

export function validateWorldviewDeclaration(raw: unknown): WorldviewDeclaration {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("worldview declaration must be an object");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) throw new Error("worldview.schemaVersion must be 1");
  if (obj.sensitivity !== "private-full") {
    throw new Error('worldview.sensitivity must be "private-full"');
  }
  if (obj.ratifiedByUser !== true) {
    throw new Error("worldview.ratifiedByUser must be strictly true (passive inference is prohibited)");
  }
  if (typeof obj.ratifiedAt !== "string" || Number.isNaN(Date.parse(obj.ratifiedAt))) {
    throw new Error("worldview.ratifiedAt must be a valid ISO-8601 date-time string");
  }
  return raw as WorldviewDeclaration;
}

export function validateTasteCardV1(card: TasteCardV1): string[] {
  const errors: string[] = [];
  if (card.schema !== "taste-card/1") errors.push("card.schema must be taste-card/1");
  if (!PROJECT_SLUG_RE.test(card.project)) errors.push(`Invalid card.project: ${card.project}`);
  if (!Number.isInteger(card.version) || card.version < 1) errors.push("card.version must be >= 1");
  if (card.kind !== "cold" && card.kind !== "full") errors.push("card.kind must be cold or full");
  if (!isValidPrivacyTier(card.tier)) errors.push(`Invalid card.tier: ${String(card.tier)}`);
  if (!SHA256_HEX_RE.test(card.based_on.ledger_sha256)) errors.push("Invalid card.based_on.ledger_sha256");
  if (card.kind === "cold" && card.claims.length > 0) {
    errors.push("Cold taste card must not contain claims");
  }
  for (const cl of card.claims) {
    if (new Set(cl.evidence).size < 3) errors.push(`Claim ${cl.id} requires >= 3 unique evidence IDs`);
    if (cl.n < 15 && cl.status !== "hypothesis") {
      errors.push(`Claim ${cl.id} has n=${cl.n} (<15) and must have status "hypothesis"`);
    }
  }
  if (card.proposals.length > 5) errors.push("TasteCard proposals must not exceed 5");
  return errors;
}

export function validateTasteGraphV1(graph: TasteGraphV1): string[] {
  const errors: string[] = [];
  if (graph.schemaVersion !== 1) errors.push("graph.schemaVersion must be 1");
  if (!PROJECT_SLUG_RE.test(graph.project)) errors.push(`Invalid graph.project: ${graph.project}`);
  if (!isValidPrivacyTier(graph.tier)) errors.push(`Invalid graph.tier: ${String(graph.tier)}`);
  if (!SHA256_HEX_RE.test(graph.integrity.canonicalSha256)) errors.push("Invalid graph.integrity.canonicalSha256");
  for (const axis of graph.sensibility.axes) {
    if (!Number.isFinite(axis.score) || axis.score < -1 || axis.score > 1) {
      errors.push(`Axis ${axis.id} score out of [-1, 1]`);
    }
    if (!Number.isFinite(axis.confidence) || axis.confidence < 0 || axis.confidence > 1) {
      errors.push(`Axis ${axis.id} confidence out of [0, 1]`);
    }
    if (!Number.isFinite(axis.uncertainty) || axis.uncertainty < 0) {
      errors.push(`Axis ${axis.id} uncertainty must be >= 0`);
    }
  }
  if (graph.worldview) {
    try {
      validateWorldviewDeclaration(graph.worldview);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return errors;
}
