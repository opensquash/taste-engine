import { createHash } from "node:crypto";
import {
  PRIVACY_TIER_RANK,
  type EvidenceRef,
  type PrivacyTier,
  type RedactionPolicy,
  type SensibilityAxis,
  type SignalModalityId,
  type TasteCardV1,
  type TasteGraphV1,
} from "../schema/types.ts";
import { sanitizeUntrustedText } from "./sanitize.ts";
import { scrubPublicUrl } from "./ssrf.ts";

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const RAW_URL_RE = /\bhttps?:\/\/[^\s)>"']+/gi;
const RAW_FILE_PATH_RE = /(?:~\/|\/(?:home|Users|var|etc|tmp|opt|mnt)\/)[^\s)>"']+/gi;
const TOKEN_PARAM_RE = /\b(?:api[_-]?key|token|secret|auth|password|session|jwt|bearer)=[^\s&;]+/gi;

export function scrubPiiString(raw: string, opts: { readonly dropFilenames: boolean; readonly dropUrls?: boolean }): {
  readonly text: string;
  readonly redactions: number;
} {
  let redactions = 0;
  let text = sanitizeUntrustedText(raw, 300).text;

  text = text.replace(EMAIL_RE, () => {
    redactions++;
    return "[redacted-email]";
  });
  text = text.replace(IPV4_RE, () => {
    redactions++;
    return "[redacted-ip]";
  });
  text = text.replace(TOKEN_PARAM_RE, () => {
    redactions++;
    return "[redacted-credential]";
  });

  if (opts.dropUrls) {
    text = text.replace(RAW_URL_RE, () => {
      redactions++;
      return "[redacted-url]";
    });
  } else {
    text = text.replace(RAW_URL_RE, (match) => {
      const scrubbed = scrubPublicUrl(match);
      if (!scrubbed.url) {
        redactions++;
        return "[redacted-private-url]";
      }
      if (scrubbed.url !== match) redactions++;
      return scrubbed.url;
    });
  }

  if (opts.dropFilenames) {
    text = text.replace(RAW_FILE_PATH_RE, () => {
      redactions++;
      return "[redacted-path]";
    });
  }

  return { text: text.trim(), redactions };
}

export function buildRedactionPolicy(
  targetTier: PrivacyTier,
  opts: { readonly includeWorldview?: boolean; readonly allowPublicWorldview?: boolean } = {},
): RedactionPolicy {
  const allowWorldview =
    targetTier === "private-full"
      ? true
      : targetTier === "scoped-lens"
        ? opts.includeWorldview === true
        : opts.includeWorldview === true && opts.allowPublicWorldview === true;

  return {
    targetTier,
    allowWorldview,
    allowPublicWorldview: opts.allowPublicWorldview === true,
    dropPrivateUrlsAndEmails: true,
    dropRawFilenames: targetTier !== "private-full",
  };
}

export function isTierAllowed(itemTier: PrivacyTier, targetTier: PrivacyTier): boolean {
  return PRIVACY_TIER_RANK[itemTier] <= PRIVACY_TIER_RANK[targetTier];
}

function projectEvidenceRef(
  ref: EvidenceRef,
  policy: RedactionPolicy,
): { readonly ref: EvidenceRef | null; readonly redactions: number } {
  if (ref.modality === "worldview" && !policy.allowWorldview) {
    return { ref: null, redactions: 1 };
  }
  if (!isTierAllowed(ref.tier, policy.targetTier)) {
    return { ref: null, redactions: 1 };
  }
  const scrubbed = scrubPiiString(ref.label, {
    dropFilenames: policy.dropRawFilenames,
    dropUrls: policy.targetTier === "public-card",
  });
  return {
    ref: {
      ...ref,
      label: scrubbed.text,
      observedAt: ref.observedAt && policy.targetTier === "public-card" ? ref.observedAt.slice(0, 7) : ref.observedAt,
    },
    redactions: scrubbed.redactions,
  };
}

export function canonicalSha256(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export function projectGraphForTier(
  graph: TasteGraphV1,
  policy: RedactionPolicy,
): { readonly graph: TasteGraphV1; readonly redactedFieldCount: number; readonly worldviewIncluded: boolean } {
  let redacted = 0;

  const projectedEvidence: EvidenceRef[] = [];
  for (const ref of graph.provenance.evidenceIndex) {
    const res = projectEvidenceRef(ref, policy);
    redacted += res.redactions;
    if (res.ref) projectedEvidence.push(res.ref);
  }

  const projectedAxes: SensibilityAxis[] = graph.sensibility.axes.map((axis) => {
    const keptRefs: EvidenceRef[] = [];
    for (const ref of axis.evidenceRefs) {
      const res = projectEvidenceRef(ref, policy);
      redacted += res.redactions;
      if (res.ref) keptRefs.push(res.ref);
    }
    const keptAnti: EvidenceRef[] = [];
    for (const ref of axis.antiSignals) {
      const res = projectEvidenceRef(ref, policy);
      redacted += res.redactions;
      if (res.ref) keptAnti.push(res.ref);
    }
    return {
      ...axis,
      evidenceRefs: keptRefs,
      antiSignals: keptAnti,
      ...(axis.userOverride
        ? {
            userOverride: {
              ...axis.userOverride,
              note: scrubPiiString(axis.userOverride.note, {
                dropFilenames: policy.dropRawFilenames,
                dropUrls: policy.targetTier === "public-card",
              }).text,
            },
          }
        : {}),
    };
  });

  const projectedAnti: EvidenceRef[] = [];
  for (const ref of graph.sensibility.antiTasteRules) {
    const res = projectEvidenceRef(ref, policy);
    redacted += res.redactions;
    if (res.ref) projectedAnti.push(res.ref);
  }

  const projectedFrontier: EvidenceRef[] = [];
  for (const ref of graph.sensibility.frontierCuriosities) {
    const res = projectEvidenceRef(ref, policy);
    redacted += res.redactions;
    if (res.ref) projectedFrontier.push(res.ref);
  }

  const taxonomyOut: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(graph.taxonomy)) {
    if (k === "worldview" && !policy.allowWorldview) {
      redacted++;
      continue;
    }
    if (k === "visualTokens" || !v) {
      if (v) taxonomyOut[k] = v;
      continue;
    }
    const sig = v as NonNullable<TasteGraphV1["taxonomy"]["music"]>;
    taxonomyOut[k] = {
      topClusters: sig.topClusters.map((c) => {
        const s = scrubPiiString(c.name, {
          dropFilenames: policy.dropRawFilenames,
          dropUrls: policy.targetTier === "public-card",
        });
        redacted += s.redactions;
        return { ...c, name: s.text };
      }),
      antiClusters: sig.antiClusters.map((c) => {
        const s = scrubPiiString(c.name, {
          dropFilenames: policy.dropRawFilenames,
          dropUrls: policy.targetTier === "public-card",
        });
        redacted += s.redactions;
        return { ...c, name: s.text };
      }),
      frontierClusters: sig.frontierClusters.map((c) => {
        const s = scrubPiiString(c.name, {
          dropFilenames: policy.dropRawFilenames,
          dropUrls: policy.targetTier === "public-card",
        });
        redacted += s.redactions;
        return { ...c, name: s.text };
      }),
      behavioralNotes: sig.behavioralNotes.map((n) => {
        const s = scrubPiiString(n, {
          dropFilenames: policy.dropRawFilenames,
          dropUrls: policy.targetTier === "public-card",
        });
        redacted += s.redactions;
        return s.text;
      }),
    };
  }

  const includeWorldview = Boolean(graph.worldview && policy.allowWorldview);
  if (graph.worldview && !includeWorldview) {
    redacted++;
  }

  const presentModalities = includeWorldview
    ? graph.coverage.presentModalities
    : graph.coverage.presentModalities.filter((m) => m !== "worldview");
  const missingModalities: readonly SignalModalityId[] = includeWorldview
    ? graph.coverage.missingModalities
    : graph.coverage.missingModalities.includes("worldview")
      ? graph.coverage.missingModalities
      : [...graph.coverage.missingModalities, "worldview" as const];
  const perModalityCounts = {
    ...graph.coverage.perModalityCounts,
    worldview: includeWorldview ? graph.coverage.perModalityCounts.worldview : 0,
  };

  const withoutIntegrity: Omit<TasteGraphV1, "integrity"> = {
    schemaVersion: 1,
    snapshotId: graph.snapshotId,
    project: graph.project,
    generatedAt: graph.generatedAt,
    tier: policy.targetTier,
    coverage: {
      presentModalities,
      missingModalities,
      perModalityCounts,
    },
    ...(graph.validation ? { validation: graph.validation } : {}),
    provenance: {
      ledgerSha256: graph.provenance.ledgerSha256,
      evidenceIndex: projectedEvidence,
      rorschachTrialCount: graph.provenance.rorschachTrialCount,
      ...(graph.provenance.rorschachLogSha256 ? { rorschachLogSha256: graph.provenance.rorschachLogSha256 } : {}),
      sanitizationWarnings: graph.provenance.sanitizationWarnings,
    },
    taxonomy: taxonomyOut as TasteGraphV1["taxonomy"],
    sensibility: {
      axes: projectedAxes,
      antiTasteRules: projectedAnti,
      frontierCuriosities: projectedFrontier,
    },
    temporal: graph.temporal,
    ...(includeWorldview && graph.worldview ? { worldview: graph.worldview } : {}),
  };

  const projected: TasteGraphV1 = {
    ...withoutIntegrity,
    integrity: {
      canonicalSha256: canonicalSha256(withoutIntegrity),
    },
  };

  return {
    graph: projected,
    redactedFieldCount: redacted,
    worldviewIncluded: includeWorldview,
  };
}

export function projectTasteCardForTier(
  card: TasteCardV1,
  policy: RedactionPolicy,
): TasteCardV1 {
  const dropUrls = policy.targetTier === "public-card";
  const dropFilenames = policy.dropRawFilenames;
  const scrub = (s: string) => scrubPiiString(s, { dropFilenames, dropUrls }).text;

  return {
    ...card,
    tier: policy.targetTier,
    claims: card.claims
      .filter((cl) => policy.allowWorldview || !cl.id.includes("worldview"))
      .map((cl) => ({ ...cl, text: scrub(cl.text) })),
    vocabulary: {
      yes: card.vocabulary.yes.map(scrub),
      no: card.vocabulary.no.map(scrub),
    },
    drift: card.drift.map(scrub),
    open_questions: card.open_questions.map(scrub),
    proposals: card.proposals.map((p) => ({
      ...p,
      rationale: scrub(p.rationale),
    })),
  };
}
