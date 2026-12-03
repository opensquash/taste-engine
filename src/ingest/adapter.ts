import { sha256Hex, type TasteStore } from "../ledger/store.ts";
import type {
  EvidenceRef,
  IngestContext,
  NormalizedModalityBatch,
  PrivacyTier,
  SignalModalityId,
  Valence,
} from "../schema/types.ts";
import { createSanitizer } from "../security/sanitize.ts";
import { scrubPublicUrl } from "../security/ssrf.ts";

export function createDefaultIngestContext(
  project: string,
  opts: { readonly session?: string; readonly now?: string } = {},
): IngestContext {
  return {
    project,
    session: opts.session ?? "ingest",
    now: opts.now ?? new Date().toISOString(),
    sanitize: createSanitizer(scrubPublicUrl),
  };
}

export function makeEvidenceRef(input: {
  readonly modality: SignalModalityId;
  readonly valence: Valence;
  readonly label: string;
  readonly weight: number;
  readonly tier?: PrivacyTier;
  readonly observedAt?: string;
}): EvidenceRef {
  const id = `ev:${input.modality}:${sha256Hex(`${input.modality}|${input.valence}|${input.label}`).slice(0, 10)}`;
  return {
    id,
    modality: input.modality,
    valence: input.valence,
    label: input.label,
    weight: +Math.max(0, Math.min(1, input.weight)).toFixed(3),
    tier: input.tier ?? "scoped-lens",
    ...(input.observedAt ? { observedAt: input.observedAt } : {}),
  };
}

export function commitBatchToStore(
  store: TasteStore,
  batch: NormalizedModalityBatch,
): { readonly addedItems: number; readonly duplicateItems: number; readonly addedReactions: number } {
  let addedItems = 0;
  let duplicateItems = 0;
  for (const item of batch.items) {
    const res = store.addItem(item);
    if (res.duplicate) duplicateItems++;
    else addedItems++;
  }
  let addedReactions = 0;
  for (const r of batch.reactions) {
    store.addReaction(r);
    addedReactions++;
  }
  return { addedItems, duplicateItems, addedReactions };
}

export function topEntries(
  map: ReadonlyMap<string, { readonly weight: number; readonly count: number }>,
  limit = 10,
): Array<{ readonly name: string; readonly weight: number; readonly sampleSize: number }> {
  return [...map.entries()]
    .sort((a, b) => b[1].weight - a[1].weight || b[1].count - a[1].count || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, v]) => ({ name, weight: +v.weight.toFixed(3), sampleSize: v.count }));
}
