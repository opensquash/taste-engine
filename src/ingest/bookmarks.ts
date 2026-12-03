import { makeReactionId, sha256Hex } from "../ledger/store.ts";
import type {
  AxisSignalObservation,
  EvidenceRef,
  IngestContext,
  ItemV2,
  ModalityAdapter,
  NormalizedModalityBatch,
  ReactionV2,
} from "../schema/types.ts";
import { mergeWarningCounts } from "../security/sanitize.ts";
import { makeEvidenceRef, topEntries } from "./adapter.ts";
import { parseCsvRecords } from "./csv.ts";

export type BookmarksIngestInput =
  | { readonly kind: "netscape-html"; readonly html: string }
  | { readonly kind: "raindrop-json"; readonly items: readonly { readonly title?: string; readonly link?: string; readonly url?: string; readonly tags?: readonly string[]; readonly collection?: string }[] }
  | { readonly kind: "raindrop-csv"; readonly csv: string }
  | { readonly kind: "arena-json"; readonly channelTitle?: string; readonly contents?: readonly { readonly title?: string; readonly source?: { readonly url?: string }; readonly class?: string }[] }
  | { readonly kind: "markdown-vault"; readonly markdown: string };

interface ParsedBookmark {
  readonly title: string;
  readonly url: string;
  readonly tags: readonly string[];
  readonly folder?: string;
}

const DOMAIN_AXIS_HINTS: ReadonlyArray<{
  readonly re: RegExp;
  readonly axis: AxisSignalObservation["axis"];
  readonly dir: number;
  readonly theme: string;
}> = [
  { re: /\b(?:typography|swiss|grid|layout|editorial|design|monotype|fonts)\b/i, axis: "structural_density", dir: 0.45, theme: "typography-and-grid" },
  { re: /\b(?:brutalist|brutalism|architecture|concrete|minimal|bauhaus)\b/i, axis: "ornament_vs_restraint", dir: -0.65, theme: "architectural-restraint" },
  { re: /\b(?:systems|compilers|formal|verification|unix|kernel|local-first|cryptography)\b/i, axis: "canonical_vs_esoteric", dir: 0.6, theme: "systems-engineering" },
  { re: /\b(?:philosophy|essay|aesthetics|criticism|history|literature|phenomenology)\b/i, axis: "ambiguity_tolerance", dir: 0.55, theme: "essays-and-philosophy" },
  { re: /\b(?:craft|woodworking|printmaking|letterpress|analog|film|ceramic)\b/i, axis: "craft_vs_gloss", dir: -0.25, theme: "tactile-craft" },
];

function parseNetscapeHtml(html: string): ParsedBookmark[] {
  const out: ParsedBookmark[] = [];
  let currentFolder = "general";
  const tokenRe = /<h3[^>]*>([\s\S]*?)<\/h3>|<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(html)) !== null) {
    if (match[1] !== undefined) {
      currentFolder = match[1].replace(/<[^>]+>/g, "").trim() || "general";
    } else if (match[2] !== undefined) {
      out.push({
        url: match[2].trim(),
        title: (match[3] ?? "").replace(/<[^>]+>/g, "").trim() || match[2].trim(),
        tags: [currentFolder.toLowerCase()],
        folder: currentFolder,
      });
    }
  }
  return out;
}

function parseMarkdownLinks(md: string): ParsedBookmark[] {
  const out: ParsedBookmark[] = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(md)) !== null) {
    out.push({
      title: match[1]!.trim(),
      url: match[2]!.trim(),
      tags: ["markdown-vault"],
    });
  }
  return out;
}

export const bookmarksModalityAdapter: ModalityAdapter<BookmarksIngestInput> = {
  id: "bookmarks",
  formatName: "netscape-html + raindrop + are.na + markdown",
  canHandle(input: unknown): boolean {
    if (!input || typeof input !== "object") return false;
    const k = (input as Record<string, unknown>).kind;
    return (
      k === "netscape-html" ||
      k === "raindrop-json" ||
      k === "raindrop-csv" ||
      k === "arena-json" ||
      k === "markdown-vault"
    );
  },
  ingest(input: BookmarksIngestInput, ctx: IngestContext): NormalizedModalityBatch {
    const now = ctx.now ?? new Date().toISOString();
    const warnings: Record<string, number> = {};
    const items: ItemV2[] = [];
    const reactions: ReactionV2[] = [];
    const evidence: EvidenceRef[] = [];
    const axisSignals: AxisSignalObservation[] = [];

    let rawList: ParsedBookmark[] = [];
    if (input.kind === "netscape-html") {
      rawList = parseNetscapeHtml(input.html);
    } else if (input.kind === "raindrop-json") {
      rawList = input.items.map((it) => ({
        title: it.title ?? it.link ?? it.url ?? "",
        url: it.link ?? it.url ?? "",
        tags: [...(it.tags ?? []), ...(it.collection ? [it.collection] : [])],
        folder: it.collection,
      }));
    } else if (input.kind === "raindrop-csv") {
      rawList = parseCsvRecords(input.csv).map((r) => ({
        title: r.title ?? r.Title ?? r.url ?? "",
        url: r.url ?? r.URL ?? r.link ?? "",
        tags: (r.tags ?? r.Tags ?? "")
          .split(/[,;]/)
          .map((t) => t.trim())
          .filter(Boolean),
        folder: r.folder ?? r.Folder ?? r.collection,
      }));
    } else if (input.kind === "arena-json") {
      const chTag = input.channelTitle ? [input.channelTitle.toLowerCase()] : ["are.na"];
      rawList = (input.contents ?? [])
        .filter((b) => b.source?.url)
        .map((b) => ({
          title: b.title || b.source!.url!,
          url: b.source!.url!,
          tags: chTag,
          folder: input.channelTitle,
        }));
    } else {
      rawList = parseMarkdownLinks(input.markdown);
    }

    const domainCounts = new Map<string, { weight: number; count: number }>();
    const themeCounts = new Map<string, { weight: number; count: number }>();
    let droppedPrivate = 0;
    let seq = 0;

    for (const bm of rawList) {
      const scrubbedUrl = ctx.sanitize.sanitizeUrl(bm.url);
      if (!scrubbedUrl.url) {
        droppedPrivate++;
        const reasonKey = `bookmark-url-dropped:${scrubbedUrl.droppedReason ?? "invalid"}`;
        warnings[reasonKey] = (warnings[reasonKey] ?? 0) + 1;
        continue;
      }
      const cleanTitle = ctx.sanitize.sanitizeText(bm.title, 180);
      mergeWarningCounts(warnings, cleanTitle.warnings);
      const cleanTags = bm.tags
        .map((t) => ctx.sanitize.sanitizeText(t, 48))
        .filter((t) => {
          mergeWarningCounts(warnings, t.warnings);
          return !t.suspicious && t.text.length > 0;
        })
        .map((t) => t.text.toLowerCase());

      if (cleanTitle.suspicious) {
        warnings["bookmark-suspicious-title"] = (warnings["bookmark-suspicious-title"] ?? 0) + 1;
      }

      const host = new URL(scrubbedUrl.url).hostname.replace(/^www\./, "");
      const domCur = domainCounts.get(host) ?? { weight: 0, count: 0 };
      domCur.weight += 0.35;
      domCur.count += 1;
      domainCounts.set(host, domCur);

      const safeTitle = cleanTitle.suspicious ? `Curated reference (${host})` : cleanTitle.text || host;
      const id = `bm-${sha256Hex(scrubbedUrl.url).slice(0, 12)}`;
      items.push({
        id,
        modality: "web",
        signalDomain: "bookmarks",
        source: input.kind,
        projects: [ctx.project],
        title: safeTitle,
        origin: scrubbedUrl.url,
        labels: {
          domain: host,
          ...(bm.folder ? { folder: ctx.sanitize.sanitizeText(bm.folder, 48).text } : {}),
        },
        added_at: now,
      });

      reactions.push({
        id: makeReactionId(`${now}|${ctx.project}|${id}|${seq++}`),
        item_id: id,
        project: ctx.project,
        session: ctx.session ?? "ingest-bookmarks",
        ts: now,
        verdict: "y",
        tags: cleanTags,
      });

      const haystack = `${safeTitle} ${cleanTags.join(" ")} ${host}`;
      for (const hint of DOMAIN_AXIS_HINTS) {
        if (hint.re.test(haystack)) {
          const tc = themeCounts.get(hint.theme) ?? { weight: 0, count: 0 };
          tc.weight += 0.5;
          tc.count += 1;
          themeCounts.set(hint.theme, tc);

          const ev = makeEvidenceRef({
            modality: "bookmarks",
            valence: "affinity",
            label: `Bookmark theme: ${hint.theme}`,
            weight: 0.65,
            tier: "public-card",
            observedAt: now,
          });
          evidence.push(ev);
          axisSignals.push({
            axis: hint.axis,
            direction: hint.dir,
            weight: 0.6,
            modality: "bookmarks",
            evidence: ev,
          });
        }
      }
    }

    const behavioralNotes: string[] = [];
    if (droppedPrivate > 0) {
      behavioralNotes.push(`Scrubbed and dropped ${droppedPrivate} private/intranet/invalid bookmark URL(s) before graph projection`);
    }
    const recurringDomains = [...domainCounts.entries()].filter(([, v]) => v.count >= 2).length;
    if (recurringDomains > 0) {
      behavioralNotes.push(`${recurringDomains} recurring reference domain(s) indicate sustained intellectual obsession`);
    }

    const combinedClusters = new Map<string, { weight: number; count: number }>();
    for (const [k, v] of themeCounts) combinedClusters.set(k, v);
    for (const [k, v] of domainCounts) {
      if (v.count >= 2) combinedClusters.set(`domain:${k}`, v);
    }

    return {
      modality: "bookmarks",
      formatName: input.kind,
      items,
      reactions,
      signature: {
        topClusters: topEntries(combinedClusters, 10),
        antiClusters: [],
        frontierClusters: topEntries(domainCounts, 6)
          .filter((d) => d.sampleSize === 1)
          .map(({ name, weight }) => ({ name: `explore:${name}`, weight })),
        behavioralNotes,
      },
      axisSignals,
      evidence,
      warnings,
    };
  },
};
