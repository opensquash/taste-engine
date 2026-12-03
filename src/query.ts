import { evaluateHoldout } from "./engine/predict.ts";
import {
  cosine,
  ensureLocalVectors,
  LOCAL_VECTOR_MODEL,
  LOCAL_VECTOR_SPACE,
  vectorizeTextQuery,
} from "./engine/vectorize.ts";
import { diffTasteSnapshots } from "./graph/diff.ts";
import { sha256Hex, type TasteStore } from "./ledger/store.ts";
import { exportLensArtifact } from "./lenses/index.ts";
import type {
  CompiledArtifact,
  ExportOptions,
  HoldoutEvalResult,
  ItemV2,
  PrivacyTier,
  ProjectV2,
  SimilarResult,
  TasteCardV1,
  TasteDiffV1,
  TasteGraphV1,
  TasteQueryService,
} from "./schema/types.ts";
import { assertValidProjectSlug } from "./schema/validate.ts";
import {
  buildRedactionPolicy,
  projectGraphForTier,
  projectTasteCardForTier,
} from "./security/redact.ts";
import { sanitizeUntrustedText } from "./security/sanitize.ts";
import { assertSafeFetchUrl, scrubPublicUrl } from "./security/ssrf.ts";

export function createTasteQueryService(
  store: TasteStore,
  defaults: { readonly allowFetch?: boolean } = {},
): TasteQueryService {
  const tasteFitScorer = (projectId: string) => {
    ensureLocalVectors(store, projectId);
    const labelled = store
      .effectiveReactions(projectId)
      .filter((r) => r.verdict === "y" || r.verdict === "n")
      .map((r) => ({ y: r.verdict === "y", v: store.loadVec(LOCAL_VECTOR_SPACE, LOCAL_VECTOR_MODEL, r.item_id) }))
      .filter((x): x is { y: boolean; v: Float32Array } => Boolean(x.v));
    if (labelled.length < 6) return null;
    return (v: Float32Array): number => {
      const top = labelled
        .map((x) => ({ y: x.y, sim: cosine(v, x.v) }))
        .sort((a, b) => b.sim - a.sim)
        .slice(0, 7);
      return +(top.filter((x) => x.y).length / top.length).toFixed(2);
    };
  };

  return {
    listProjects(): readonly ProjectV2[] {
      return store.projects();
    },

    getLatestTasteCard(
      project: string,
      opts?: { readonly tier?: PrivacyTier; readonly includeWorldview?: boolean },
    ): TasteCardV1 | null {
      assertValidProjectSlug(project);
      if (!store.hasProject(project)) throw new Error(`Unknown project: ${project}`);
      const card = store.readTasteCard(project);
      if (!card) return null;
      const tier = opts?.tier ?? "scoped-lens";
      const policy = buildRedactionPolicy(tier, { includeWorldview: opts?.includeWorldview });
      return projectTasteCardForTier(card, policy);
    },

    getLatestGraph(
      project: string,
      opts?: { readonly tier?: PrivacyTier; readonly includeWorldview?: boolean },
    ): TasteGraphV1 | null {
      assertValidProjectSlug(project);
      if (!store.hasProject(project)) throw new Error(`Unknown project: ${project}`);
      const graph = store.readTasteGraph(project);
      if (!graph) return null;
      const tier = opts?.tier ?? "scoped-lens";
      const policy = buildRedactionPolicy(tier, { includeWorldview: opts?.includeWorldview });
      return projectGraphForTier(graph, policy).graph;
    },

    findSimilar(project: string, itemOrText: string, k = 12): readonly SimilarResult[] {
      assertValidProjectSlug(project);
      if (!store.hasProject(project)) throw new Error(`Unknown project: ${project}`);
      const query = itemOrText.trim();
      if (!query) throw new Error("itemOrText query is required");
      const limit = Math.max(1, Math.min(50, k));

      ensureLocalVectors(store, project);
      const catalogue = store.catalogue();
      const targetItem = catalogue.get(query);
      const queryVec = targetItem
        ? store.loadVec(LOCAL_VECTOR_SPACE, LOCAL_VECTOR_MODEL, targetItem.id)
        : vectorizeTextQuery(sanitizeUntrustedText(query, 400).text);
      if (!queryVec) return [];

      const fitFn = tasteFitScorer(project);
      return store
        .itemsForProject(project)
        .filter((it) => !targetItem || it.id !== targetItem.id)
        .map((it) => ({ it, v: store.loadVec(LOCAL_VECTOR_SPACE, LOCAL_VECTOR_MODEL, it.id) }))
        .filter((x): x is { it: ItemV2; v: Float32Array } => Boolean(x.v))
        .map(({ it, v }) => ({
          id: it.id,
          modality: it.modality,
          signalDomain: it.signalDomain,
          title: it.title ?? it.id,
          by: it.by ?? "",
          match: +cosine(queryVec, v).toFixed(3),
          fit: fitFn ? fitFn(v) : null,
        }))
        .sort((a, b) => b.match - a.match || a.id.localeCompare(b.id))
        .slice(0, limit);
    },

    async queueIngest(input: {
      readonly project: string;
      readonly text?: string;
      readonly url?: string;
      readonly title?: string;
      readonly allowFetch?: boolean;
    }): Promise<{ readonly item: ItemV2; readonly duplicate: boolean }> {
      assertValidProjectSlug(input.project);
      if (!store.hasProject(input.project)) {
        throw new Error(`Unknown project: ${input.project}`);
      }
      if (!input.url && !input.text) {
        throw new Error("queueIngest requires either url or text");
      }

      const now = new Date().toISOString();
      const allowFetch = input.allowFetch ?? defaults.allowFetch ?? false;

      if (input.url) {
        const scrubbed = scrubPublicUrl(input.url);
        if (!scrubbed.url) {
          throw new Error(`Rejected unsafe or private URL (${scrubbed.droppedReason ?? "invalid"})`);
        }
        let fetchedTitle: string | undefined;
        let fetchedText: string | undefined;
        if (allowFetch) {
          const safeUrl = await assertSafeFetchUrl(scrubbed.url);
          const resp = await fetch(safeUrl.toString(), {
            redirect: "error",
            headers: { "user-agent": "taste-engine/1.0" },
            signal: AbortSignal.timeout(10_000),
          });
          if (!resp.ok) throw new Error(`Upstream HTTP ${resp.status}`);
          const rawBuf = new Uint8Array(await resp.arrayBuffer());
          if (rawBuf.byteLength > 2 * 1024 * 1024) {
            throw new Error("Fetched document exceeds 2 MiB safety cap");
          }
          const html = new TextDecoder("utf-8").decode(rawBuf).slice(0, 200_000);
          const titleMatch = html.match(/<title[^>]*>([^<]{1,200})<\/title>/i);
          fetchedTitle = titleMatch?.[1]?.trim();
          fetchedText = html
            .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 1200);
        }

        const cleanTitle = sanitizeUntrustedText(input.title ?? fetchedTitle ?? scrubbed.url, 180);
        const cleanBody = fetchedText ? sanitizeUntrustedText(fetchedText, 1000) : null;
        const id = `u-${sha256Hex(scrubbed.url).slice(0, 12)}`;
        const item: ItemV2 = {
          id,
          modality: "web",
          signalDomain: "bookmarks",
          source: "queue-url",
          projects: [input.project],
          title: cleanTitle.suspicious ? `Queued URL (${new URL(scrubbed.url).hostname})` : cleanTitle.text,
          origin: scrubbed.url,
          ...(cleanBody && cleanBody.text && !cleanBody.suspicious ? { text: cleanBody.text } : {}),
          added_at: now,
        };
        const res = store.addItem(item);
        ensureLocalVectors(store, input.project);
        return res;
      }

      const rawText = String(input.text ?? "").slice(0, 8000);
      const cleanText = sanitizeUntrustedText(rawText, 2000);
      const cleanTitle = sanitizeUntrustedText(input.title ?? cleanText.text.slice(0, 64), 160);
      const id = `t-${sha256Hex(cleanText.text || rawText).slice(0, 12)}`;
      const item: ItemV2 = {
        id,
        modality: "text",
        signalDomain: "bookmarks",
        source: "queue-text",
        projects: [input.project],
        title: cleanTitle.suspicious ? "Queued text specimen" : cleanTitle.text || "Queued text",
        text: cleanText.text,
        added_at: now,
      };
      const res = store.addItem(item);
      ensureLocalVectors(store, input.project);
      return res;
    },

    evaluateHoldout(project: string, opts?: { readonly k?: number }): HoldoutEvalResult {
      assertValidProjectSlug(project);
      if (!store.hasProject(project)) throw new Error(`Unknown project: ${project}`);
      return evaluateHoldout(store, project, { k: opts?.k });
    },

    exportLens(project: string, opts: ExportOptions): CompiledArtifact {
      assertValidProjectSlug(project);
      const graph = store.readTasteGraph(project);
      const card = store.readTasteCard(project);
      if (!graph || !card) {
        throw new Error(`No compiled snapshot found for project "${project}". Run \`taste compile\` first.`);
      }
      return exportLensArtifact(graph, card, opts);
    },

    diffSnapshots(
      older: TasteGraphV1,
      newer: TasteGraphV1,
      olderCard?: TasteCardV1 | null,
      newerCard?: TasteCardV1 | null,
    ): TasteDiffV1 {
      return diffTasteSnapshots(older, newer, olderCard, newerCard);
    },
  };
}
