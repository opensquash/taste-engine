import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import type {
  BallotProposal,
  CaptionRowV2,
  ItemV2,
  ProjectV2,
  ReactionV2,
  RorschachTrial,
  TagRowV2,
  TasteCardV1,
  TasteGraphV1,
  WorldviewDeclaration,
} from "../schema/types.ts";
import {
  assertValidProjectSlug,
  validateItemV2,
  validateProjectV2,
  validateReactionV2,
  validateWorldviewDeclaration,
} from "../schema/validate.ts";
import { assertContainedPath, assertSafeRelativePath } from "../security/paths.ts";

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

export function readJsonl<T>(filePath: string): T[] {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, "utf8");
  const out: T[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    out.push(JSON.parse(trimmed) as T);
  }
  return out;
}

export function appendJsonl(filePath: string, row: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  appendFileSync(filePath, `${JSON.stringify(row)}\n`, "utf8");
}

export function makeReactionId(seed: string): string {
  return `r-${sha256Hex(seed).slice(0, 16)}`;
}

export interface SnapshotBundle {
  readonly version: number;
  readonly dir: string;
  readonly card: TasteCardV1;
  readonly graph: TasteGraphV1;
  readonly markdown: string;
  readonly proposals: readonly BallotProposal[];
}

export class TasteStore {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = resolve(dir);
    mkdirSync(this.dir, { recursive: true });
  }

  path(rel: string): string {
    const safe = assertSafeRelativePath(rel);
    return assertContainedPath(this.dir, safe);
  }

  // ── Projects ────────────────────────────────────────────────────────────────
  projects(): ProjectV2[] {
    const p = this.path("projects.v2.json");
    if (!existsSync(p)) return [];
    return JSON.parse(readFileSync(p, "utf8")) as ProjectV2[];
  }

  hasProject(projectId: string): boolean {
    return this.projects().some((p) => p.id === projectId);
  }

  upsertProject(project: ProjectV2): ProjectV2 {
    const errs = validateProjectV2(project);
    if (errs.length > 0) throw new Error(`Invalid project: ${errs.join("; ")}`);
    const existing = this.projects();
    const idx = existing.findIndex((p) => p.id === project.id);
    if (idx >= 0) existing[idx] = project;
    else existing.push(project);
    existing.sort((a, b) => a.id.localeCompare(b.id));
    writeFileSync(this.path("projects.v2.json"), `${JSON.stringify(existing, null, 2)}\n`, "utf8");
    return project;
  }

  ensureDefaultProject(projectId = "default", name = "Default Profile"): ProjectV2 {
    assertValidProjectSlug(projectId);
    const existing = this.projects().find((p) => p.id === projectId);
    if (existing) return existing;
    return this.upsertProject({
      id: projectId,
      name,
      description: "Primary personal taste lens.",
      modalities: ["image", "audio", "video", "text", "web", "object", "place", "other"],
      consumers: ["os-theme", "ui-design", "ai-art", "agent-context", "public-card"],
      created_at: new Date().toISOString(),
    });
  }

  // ── Append-only Items, Reactions, Captions, Tags & Rorschach Trials ────────
  rawItems(): ItemV2[] {
    return readJsonl<ItemV2>(this.path("items.v2.jsonl"));
  }

  catalogue(): Map<string, ItemV2> {
    const map = new Map<string, ItemV2>();
    for (const item of this.rawItems()) {
      map.set(item.id, item);
    }
    return map;
  }

  itemsForProject(projectId: string): ItemV2[] {
    assertValidProjectSlug(projectId);
    return [...this.catalogue().values()].filter((it) => it.projects.includes(projectId));
  }

  addItem(item: ItemV2): { readonly item: ItemV2; readonly duplicate: boolean } {
    const errs = validateItemV2(item);
    if (errs.length > 0) throw new Error(`Invalid item: ${errs.join("; ")}`);
    const existing = this.catalogue().get(item.id);
    if (existing) {
      const mergedProjects = [...new Set([...existing.projects, ...item.projects])].sort();
      if (mergedProjects.length === existing.projects.length) {
        return { item: existing, duplicate: true };
      }
      const updated: ItemV2 = {
        ...existing,
        projects: mergedProjects,
        added_at: item.added_at,
        supersedes_item: existing.id,
      };
      appendJsonl(this.path("items.v2.jsonl"), updated);
      return { item: updated, duplicate: true };
    }
    appendJsonl(this.path("items.v2.jsonl"), item);
    return { item, duplicate: false };
  }

  reactions(): ReactionV2[] {
    return readJsonl<ReactionV2>(this.path("reactions.v2.jsonl"));
  }

  /**
   * Resolves append-only `supersedes` chains and returns effective non-excluded reactions for a project.
   */
  effectiveReactions(projectId: string): ReactionV2[] {
    assertValidProjectSlug(projectId);
    const all = this.reactions().filter((r) => r.project === projectId && !r.excluded);
    const superseded = new Set<string>();
    for (const r of all) {
      if (r.supersedes) superseded.add(r.supersedes);
    }
    return all
      .filter((r) => !superseded.has(r.id))
      .sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
  }

  addReaction(reaction: ReactionV2): ReactionV2 {
    const errs = validateReactionV2(reaction);
    if (errs.length > 0) throw new Error(`Invalid reaction: ${errs.join("; ")}`);
    if (!this.hasProject(reaction.project)) {
      throw new Error(`Unknown project: ${reaction.project}`);
    }
    appendJsonl(this.path("reactions.v2.jsonl"), reaction);
    return reaction;
  }

  captions(): Map<string, string> {
    const map = new Map<string, string>();
    for (const row of readJsonl<CaptionRowV2>(this.path("captions.v2.jsonl"))) {
      map.set(row.item_id, row.caption);
    }
    return map;
  }

  addCaption(item_id: string, caption: string, model: string, ts = new Date().toISOString()): void {
    appendJsonl(this.path("captions.v2.jsonl"), { item_id, caption, model, ts } satisfies CaptionRowV2);
  }

  tags(): TagRowV2[] {
    return readJsonl<TagRowV2>(this.path("tags.v2.jsonl"));
  }

  addTagRow(row: TagRowV2): void {
    appendJsonl(this.path("tags.v2.jsonl"), row);
  }

  rorschachTrials(projectId?: string): RorschachTrial[] {
    const all = readJsonl<RorschachTrial>(this.path("rorschach-trials.v1.jsonl"));
    return projectId ? all.filter((t) => t.project === projectId) : all;
  }

  addRorschachTrial(trial: RorschachTrial): void {
    assertValidProjectSlug(trial.project);
    appendJsonl(this.path("rorschach-trials.v1.jsonl"), trial);
  }

  rorschachLogSha256(): string | undefined {
    const p = this.path("rorschach-trials.v1.jsonl");
    return existsSync(p) ? sha256Hex(readFileSync(p)) : undefined;
  }

  // ── Worldview (strictly private-full & ratified) ────────────────────────────
  saveWorldview(decl: WorldviewDeclaration): void {
    const validated = validateWorldviewDeclaration(decl);
    writeFileSync(this.path("worldview.ratified.json"), `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  }

  loadWorldview(): WorldviewDeclaration | null {
    const p = this.path("worldview.ratified.json");
    if (!existsSync(p)) return null;
    return validateWorldviewDeclaration(JSON.parse(readFileSync(p, "utf8")));
  }

  // ── Rebuildable .f32 Vectors ────────────────────────────────────────────────
  vecRelPath(space: string, model: string, id: string): string {
    const safeSpace = space.replace(/[^a-z0-9._-]/gi, "_");
    const safeModel = model.replace(/[^a-z0-9._-]/gi, "_");
    const safeId = id.replace(/[^a-z0-9._-]/gi, "_");
    return `vectors/${safeSpace}/${safeModel}/${safeId}.f32`;
  }

  saveVec(space: string, model: string, id: string, vec: ArrayLike<number>): string {
    const rel = this.vecRelPath(space, model, id);
    const abs = this.path(rel);
    mkdirSync(dirname(abs), { recursive: true });
    const f32 = vec instanceof Float32Array ? vec : new Float32Array(vec);
    writeFileSync(abs, Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength));
    return rel;
  }

  loadVec(space: string, model: string, id: string): Float32Array | null {
    const abs = this.path(this.vecRelPath(space, model, id));
    if (!existsSync(abs)) return null;
    const buf = readFileSync(abs);
    if (buf.byteLength === 0 || buf.byteLength % 4 !== 0) return null;
    return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  }

  ledgerSha256(): string {
    const reactionsFile = this.path("reactions.v2.jsonl");
    const itemsFile = this.path("items.v2.jsonl");
    const h = createHash("sha256");
    if (existsSync(itemsFile)) h.update(readFileSync(itemsFile));
    h.update("\n--\n");
    if (existsSync(reactionsFile)) h.update(readFileSync(reactionsFile));
    return h.digest("hex");
  }

  // ── Versioned Snapshots ─────────────────────────────────────────────────────
  listSnapshotVersions(projectId: string): number[] {
    assertValidProjectSlug(projectId);
    const base = this.path(`snapshots/${projectId}`);
    if (!existsSync(base)) return [];
    return readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d+$/.test(d.name))
      .map((d) => Number(d.name))
      .sort((a, b) => a - b);
  }

  readTasteCard(projectId: string, version?: number): TasteCardV1 | null {
    assertValidProjectSlug(projectId);
    const versions = this.listSnapshotVersions(projectId);
    const v = version ?? versions[versions.length - 1];
    if (!v) return null;
    const p = this.path(`snapshots/${projectId}/${v}/taste-card.v1.json`);
    return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as TasteCardV1) : null;
  }

  readTasteGraph(projectId: string, version?: number): TasteGraphV1 | null {
    assertValidProjectSlug(projectId);
    const versions = this.listSnapshotVersions(projectId);
    const v = version ?? versions[versions.length - 1];
    if (!v) return null;
    const p = this.path(`snapshots/${projectId}/${v}/taste-graph.v1.json`);
    return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as TasteGraphV1) : null;
  }

  readSnapshotMarkdown(projectId: string, version?: number): string | null {
    assertValidProjectSlug(projectId);
    const versions = this.listSnapshotVersions(projectId);
    const v = version ?? versions[versions.length - 1];
    if (!v) return null;
    const p = this.path(`snapshots/${projectId}/${v}/TASTE.md`);
    return existsSync(p) ? readFileSync(p, "utf8") : null;
  }

  readSnapshotVector(projectId: string, version: number, relVectorPath: string): Float32Array | null {
    assertValidProjectSlug(projectId);
    const safeRel = assertSafeRelativePath(relVectorPath);
    const p = this.path(`snapshots/${projectId}/${version}/${safeRel}`);
    if (!existsSync(p)) return null;
    const buf = readFileSync(p);
    if (buf.byteLength === 0 || buf.byteLength % 4 !== 0) return null;
    return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  }

  writeSnapshotFiles(
    projectId: string,
    version: number,
    files: ReadonlyMap<string, Buffer | string>,
  ): string {
    assertValidProjectSlug(projectId);
    const snapDirRel = `snapshots/${projectId}/${version}`;
    const snapDirAbs = this.path(snapDirRel);
    mkdirSync(snapDirAbs, { recursive: true });
    for (const [rel, content] of files) {
      const safeRel = assertSafeRelativePath(rel);
      const outAbs = this.path(`${snapDirRel}/${safeRel}`);
      mkdirSync(dirname(outAbs), { recursive: true });
      if (typeof content === "string") writeFileSync(outAbs, content, "utf8");
      else writeFileSync(outAbs, content);
    }
    return snapDirAbs;
  }

  saveMediaBytes(relName: string, bytes: Uint8Array): string {
    const safeRel = assertSafeRelativePath(`media/${relName}`);
    const abs = this.path(safeRel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, bytes);
    return safeRel;
  }

  readMediaBytes(relPath: string): Uint8Array | null {
    const safeRel = assertSafeRelativePath(relPath);
    const abs = this.path(safeRel);
    if (!existsSync(abs)) return null;
    const b = readFileSync(abs);
    return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  }
}

export function resolveStoreDir(explicit?: string): string {
  if (explicit && explicit.trim()) return resolve(explicit);
  if (process.env.TASTE_ENGINE_DIR && process.env.TASTE_ENGINE_DIR.trim()) {
    return resolve(process.env.TASTE_ENGINE_DIR);
  }
  const xdg = process.env.XDG_DATA_HOME;
  if (xdg && xdg.trim()) return join(resolve(xdg), "taste-engine");
  return resolve(process.cwd(), "data");
}
