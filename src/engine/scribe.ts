import type { TasteStore } from "../ledger/store.ts";
import type { TagRowV2 } from "../schema/types.ts";
import { detectPromptInjection } from "../security/sanitize.ts";

export const OFFLINE_SCRIBE_VERSION = "scribe-offline-v1";

export interface ScribeSummary {
  readonly processed: number;
  readonly tagged: number;
  readonly suspicious: number;
  readonly skippedExisting: number;
  readonly skippedEmpty: number;
  readonly rows: readonly TagRowV2[];
}

const FACET_LEXICON: ReadonlyArray<{ readonly tag: string; readonly re: RegExp }> = [
  { tag: "brutalist", re: /\b(?:brutalist|brutalism|monolith|concrete|raw\s+slab)\b/i },
  { tag: "editorial", re: /\b(?:editorial|broadsheet|newsprint|print|bookish|magazine|serif)\b/i },
  { tag: "swiss-grid", re: /\b(?:swiss|grid|tabular|hairline|modular|alignment)\b/i },
  { tag: "monochrome", re: /\b(?:monochrome|grayscale|black\s+and\s+white|b&w|ink)\b/i },
  { tag: "high-contrast", re: /\b(?:high[- ]contrast|razor|stark|crisp|sharp)\b/i },
  { tag: "analog-grain", re: /\b(?:grain|halftone|dither|film|tactile|paper|analog|risograph)\b/i },
  { tag: "crafted", re: /\b(?:crafted|intentional|bespoke|restrained|disciplined|handmade)\b/i },
  { tag: "glossy-commercial", re: /\b(?:glossy|corporate|generic\s+saas|plastic|stock|slop|gradient)\b/i },
  { tag: "dense", re: /\b(?:dense|cockpit|information[- ]dense|compact|tight)\b/i },
  { tag: "minimal", re: /\b(?:minimal|spare|quiet|whitespace|airy|austere)\b/i },
  { tag: "kinetic", re: /\b(?:snappy|kinetic|instant|fast|crisp\s+motion)\b/i },
  { tag: "contemplative", re: /\b(?:slow|contemplative|meditative|stillness|patient)\b/i },
  { tag: "nocturnal", re: /\b(?:dark|void|nocturnal|night|obsidian|shadow)\b/i },
  { tag: "warm-paper", re: /\b(?:warm|paper|parchment|amber|ochre|cream)\b/i },
  { tag: "technical-mono", re: /\b(?:mono|monospace|terminal|tui|code|console)\b/i },
  { tag: "asymmetric", re: /\b(?:asymmetric|tension|off[- ]axis|diagonal|dynamic)\b/i },
];

const STRONG_YES_RE = /\b(?:love\s+this|strong\s+yes|keep\s+this|exact(?:ly)?\s+right|masterpiece|perfect|obsessed)\b/i;
const STRONG_NO_RE = /\b(?:hate\s+this|hard\s+no|never\s+use|terrible|trash|generic\s+slop|awful|reject\s+this)\b/i;

function extractOfflineTags(text: string): string[] {
  const tags = new Set<string>();
  for (const entry of FACET_LEXICON) {
    if (entry.re.test(text)) tags.add(entry.tag);
  }
  return [...tags].sort().slice(0, 12);
}

function inferOfflineVerdict(text: string): { readonly value: "y" | "n" | "m"; readonly confidence: number } | null {
  const yesHit = STRONG_YES_RE.test(text);
  const noHit = STRONG_NO_RE.test(text);
  if (yesHit && !noHit) return { value: "y", confidence: 0.86 };
  if (noHit && !yesHit) return { value: "n", confidence: 0.86 };
  return null;
}

/**
 * Non-destructive offline Scribe:
 * - Reads reactions.v2.jsonl read-only and NEVER mutates reaction rows or note.text.
 * - Flags prompt-injection directives suspicious: true with tags=[] and no verdict_inferred.
 * - Emits verdict_inferred ONLY when explicit reaction.verdict === null and confidence >= 0.8.
 */
export function runOfflineScribe(
  store: TasteStore,
  opts: {
    readonly project?: string;
    readonly scribeVersion?: string;
    readonly now?: string;
  } = {},
): ScribeSummary {
  const scribeVersion = opts.scribeVersion ?? OFFLINE_SCRIBE_VERSION;
  const existingKeys = new Set(store.tags().map((t) => `${t.reaction_id}::${t.scribe_version}`));

  const reactions = store
    .reactions()
    .filter((r) => !r.excluded && (!opts.project || r.project === opts.project));

  let processed = 0;
  let tagged = 0;
  let suspicious = 0;
  let skippedExisting = 0;
  let skippedEmpty = 0;
  const rows: TagRowV2[] = [];

  for (const r of reactions) {
    const key = `${r.id}::${scribeVersion}`;
    if (existingKeys.has(key)) {
      skippedExisting++;
      continue;
    }
    const noteText = String(r.note?.text ?? "").trim();
    if (!noteText) {
      skippedEmpty++;
      continue;
    }

    processed++;
    const ts = opts.now ?? new Date().toISOString();
    const inj = detectPromptInjection(noteText);
    if (inj.suspicious) {
      const row: TagRowV2 = {
        reaction_id: r.id,
        item_id: r.item_id,
        project: r.project,
        scribe_version: scribeVersion,
        ts,
        tags: [],
        suspicious: true,
        suspicious_reason: inj.reasons.join(","),
        model: "guard",
      };
      store.addTagRow(row);
      existingKeys.add(key);
      suspicious++;
      rows.push(row);
      continue;
    }

    const extracted = extractOfflineTags(noteText);
    const inferred = r.verdict === null ? inferOfflineVerdict(noteText) : null;

    const row: TagRowV2 = {
      reaction_id: r.id,
      item_id: r.item_id,
      project: r.project,
      scribe_version: scribeVersion,
      ts,
      tags: extracted,
      suspicious: false,
      model: scribeVersion,
      ...(r.verdict === null && inferred && inferred.confidence >= 0.8
        ? {
            verdict_inferred: {
              value: inferred.value,
              confidence: inferred.confidence,
              by: scribeVersion,
            },
          }
        : {}),
    };
    store.addTagRow(row);
    existingKeys.add(key);
    tagged++;
    rows.push(row);
  }

  return {
    processed,
    tagged,
    suspicious,
    skippedExisting,
    skippedEmpty,
    rows,
  };
}
