import { createHash } from "node:crypto";
import type { TasteStore } from "../ledger/store.ts";
import type { ItemV2 } from "../schema/types.ts";

export const LOCAL_VECTOR_SPACE = "local-feature" as const;
export const LOCAL_VECTOR_MODEL = "local-hash-256";
export const LOCAL_VECTOR_DIM = 256;

const STOPWORDS = new Set([
  "about", "after", "again", "also", "been", "being", "both", "could", "does", "dont", "even",
  "feel", "feels", "from", "good", "have", "here", "into", "just", "kind", "like", "look", "looks",
  "make", "more", "most", "much", "nice", "really", "some", "sort", "still", "such", "than", "that",
  "their", "them", "then", "there", "these", "they", "thing", "things", "this", "very", "want",
  "well", "were", "what", "when", "where", "which", "while", "with", "would", "your",
]);

export function tokenizeFeatures(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function hashFeatureBucket(feature: string, dim: number): { readonly index: number; readonly sign: number } {
  const digest = createHash("sha256").update(feature).digest();
  const rawIdx = digest.readUInt32BE(0);
  const signByte = digest[4] ?? 0;
  return {
    index: rawIdx % dim,
    sign: (signByte & 1) === 0 ? 1 : -1,
  };
}

function addWeightedFeature(vec: Float32Array, feature: string, weight: number): void {
  const { index, sign } = hashFeatureBucket(feature, vec.length);
  vec[index] = (vec[index] ?? 0) + sign * weight;
}

export function normalizeVector(vec: Float32Array): Float32Array {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] ?? 0;
    normSq += v * v;
  }
  if (normSq === 0) return vec;
  const inv = 1 / Math.sqrt(normSq);
  for (let i = 0; i < vec.length; i++) {
    vec[i] = (vec[i] ?? 0) * inv;
  }
  return vec;
}

/**
 * Zero-GPU deterministic signed-feature-hashing vectorizer for any ItemV2 or free-text query.
 * Produces normalized 256-d Float32Arrays compatible with cosine similarity, k-means, and kNN-7.
 */
export function vectorizeItem(
  item: ItemV2,
  extra?: { readonly caption?: string; readonly tags?: readonly string[] },
  dim = LOCAL_VECTOR_DIM,
): Float32Array {
  const vec = new Float32Array(dim);
  addWeightedFeature(vec, `modality:${item.modality}`, 0.9);
  addWeightedFeature(vec, `domain:${item.signalDomain}`, 0.9);
  addWeightedFeature(vec, `source:${item.source.toLowerCase()}`, 0.5);

  if (item.labels) {
    for (const [k, rawVal] of Object.entries(item.labels)) {
      const val =
        typeof rawVal === "number"
          ? rawVal < 0.34
            ? "low"
            : rawVal < 0.67
              ? "mid"
              : "high"
          : String(rawVal).toLowerCase();
      addWeightedFeature(vec, `label:${k.toLowerCase()}=${val}`, 2.2);
    }
  }

  for (const tag of extra?.tags ?? []) {
    const clean = tag.trim().toLowerCase();
    if (clean) addWeightedFeature(vec, `tag:${clean}`, 1.8);
  }

  const textParts = [item.title ?? "", item.by ?? "", item.caption ?? "", extra?.caption ?? "", item.text ?? ""]
    .filter(Boolean)
    .join(" ");
  const tokens = tokenizeFeatures(textParts);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    addWeightedFeature(vec, `uni:${tok}`, 1.0);
    if (i + 1 < tokens.length) {
      addWeightedFeature(vec, `bi:${tok}_${tokens[i + 1]!}`, 0.7);
    }
  }

  return normalizeVector(vec);
}

export function vectorizeTextQuery(query: string, dim = LOCAL_VECTOR_DIM): Float32Array {
  const vec = new Float32Array(dim);
  const tokens = tokenizeFeatures(query);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    addWeightedFeature(vec, `uni:${tok}`, 1.0);
    addWeightedFeature(vec, `tag:${tok}`, 1.1);
    if (i + 1 < tokens.length) {
      addWeightedFeature(vec, `bi:${tok}_${tokens[i + 1]!}`, 0.7);
    }
  }
  return normalizeVector(vec);
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  return normA > 0 && normB > 0 ? dot / Math.sqrt(normA * normB) : 0;
}

export function meanVector(vectors: readonly ArrayLike<number>[]): Float32Array {
  if (vectors.length === 0) return new Float32Array(0);
  const dim = vectors[0]!.length;
  const out = new Float32Array(dim);
  for (const v of vectors) {
    for (let i = 0; i < dim; i++) {
      out[i] = (out[i] ?? 0) + (v[i] ?? 0) / vectors.length;
    }
  }
  return out;
}

export function deterministicKMeans(
  vectors: readonly Float32Array[],
  kMax = 3,
  iters = 10,
): Float32Array[] {
  if (vectors.length === 0) return [];
  const k = Math.min(kMax, vectors.length);
  const dim = vectors[0]!.length;
  let centroids: Float32Array[] = Array.from({ length: k }, (_, i) => {
    const idx = Math.min(vectors.length - 1, Math.floor((i * vectors.length) / k));
    return new Float32Array(vectors[idx]!);
  });

  for (let iter = 0; iter < iters; iter++) {
    const buckets: Float32Array[][] = Array.from({ length: k }, () => []);
    for (const v of vectors) {
      let bestIdx = 0;
      let bestSim = -Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const sim = cosine(v, centroids[c]!);
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = c;
        }
      }
      buckets[bestIdx]!.push(v);
    }
    centroids = centroids.map((old, idx) => {
      const bucket = buckets[idx]!;
      return bucket.length > 0 ? meanVector(bucket) : old.length > 0 ? new Float32Array(old) : new Float32Array(dim);
    });
  }
  return centroids;
}

export function f32Buffer(vec: ArrayLike<number>): Buffer {
  const arr = vec instanceof Float32Array ? vec : new Float32Array(vec);
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
}

/**
 * Ensures every item in the project has a deterministic offline .f32 feature vector stored on disk.
 */
export function ensureLocalVectors(
  store: TasteStore,
  projectId: string,
  opts: { readonly force?: boolean } = {},
): { readonly computed: number; readonly cached: number; readonly total: number } {
  const items = store.itemsForProject(projectId);
  const captions = store.captions();
  const tagsByItem = new Map<string, Set<string>>();

  for (const r of store.effectiveReactions(projectId)) {
    const set = tagsByItem.get(r.item_id) ?? new Set<string>();
    for (const t of r.tags) set.add(t);
    tagsByItem.set(r.item_id, set);
  }
  for (const tr of store.tags()) {
    if (tr.project !== projectId || tr.suspicious) continue;
    const set = tagsByItem.get(tr.item_id) ?? new Set<string>();
    for (const t of tr.tags) set.add(t);
    tagsByItem.set(tr.item_id, set);
  }

  let computed = 0;
  let cached = 0;
  for (const item of items) {
    if (!opts.force && store.loadVec(LOCAL_VECTOR_SPACE, LOCAL_VECTOR_MODEL, item.id)) {
      cached++;
      continue;
    }
    const vec = vectorizeItem(item, {
      caption: captions.get(item.id),
      tags: [...(tagsByItem.get(item.id) ?? [])],
    });
    store.saveVec(LOCAL_VECTOR_SPACE, LOCAL_VECTOR_MODEL, item.id, vec);
    computed++;
  }
  return { computed, cached, total: items.length };
}
