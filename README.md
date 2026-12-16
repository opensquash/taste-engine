# taste-engine

Zero-dependency, offline-first Personal Taste Ledger, Quiet Room Rorschach UX/UI calibration studio, empirical held-out validator, and privacy-tiered `TASTE.md` compiler built on Bun `>= 1.4.5`.

> Part of the [opensquash](https://github.com/opensquash) open-source toolkit (`v1.0.0`, **MIT**, zero runtime dependencies; showcase page at `squash.tools/work` pending DNS cutover).

## Highlights

- **4-Primitive Append-Only Ledger (`schemas/*.json`, Draft 2020-12):** Medium-agnostic `Item`, `Representation`, `Reaction` (`supersedes`, `excluded`, somatic `dwell_ms`, pairwise choices), and `Project` lenses (the same artifact can be `yes` in one project and `no` in another) stored as append-only JSONL with rebuildable `.f32` vectors.
- **Zero-GPU Empirical Held-Out Validation (`taste eval`):** Chronological 80/20 held-out test (`minLabelled = 20` binary `y`/`n` reactions) comparing centroid + kNN-7 against a majority baseline using `local-hash-256` (deterministic 256-d SHA-256 signed lexical/tag feature hashing, or optional external `.f32` embeddings; per-modality breakdown).
- **Four Disciplined Engine Roles (*"Only the Human Reacts"*):**
  - **Scribe:** Non-destructive offline tagging; `note.text` immutable; `verdict_inferred` restricted strictly to `verdict === null && confidence >= 0.8`; prompt-injection notes flagged `suspicious: true`.
  - **Miner:** Hard `verifySnapshotCitations()` pre-write gate (`cold` `< 30` verdicts with `0` claims, `>= 3` unique valid reaction citations per claim, `n < 15` marked `hypothesis`, counter-evidence, non-monotonic binned axes such as `crafted > raw > glossy-commercial`).
  - **Ballot:** Read-only WCAG 2.x AA design-token proposer (`<= 5` evidence-cited proposals per snapshot, `>= 4.5:1` text / `>= 3.0:1` chrome via `contrastRatio`/`deriveInk`, zero consumer mutations).
  - **Read-Only MCP (`taste mcp`):** Strictly 4 tools (`taste.snapshot`, `taste.similar`, `taste.ingest`, `taste.projects`) — zero reaction-mutation tools, redacted `scoped-lens` default.
- **Seven Offline Signal Modalities:** Music (`spotify-archiver` Canonical Archive Schema v1 + raw Spotify GDPR JSON), Bookmarks (Netscape HTML, Raindrop CSV/JSON, Are.na JSON, Markdown vaults), Quiet Room + zero-copyright generative 7-dimension Rorschach calibration studio (Bayesian Bradley-Terry + `"reject_both"` anti-taste), Visual Art manifests, Books (Goodreads + StoryGraph CSV incl. explicit DNF), Movies (Letterboxd bounded zero-dep PKZIP/CSV incl. rewatches & per-user z-score calibration), and strictly opt-in `private-full` ratified `worldview.yaml`.
- **Privacy-Tiered Downstream Target Compilers (`public-card < scoped-lens < private-full`):** Compile one sovereign graph into `os-theme` (Base16/Base24 YAML + WCAG AA + ANSI + CSS + design-physics JSON), `ui-design` / `web-profile`, `ai-art` (with explicit negative-prompt anti-taste), `media-discovery`, `writing-thought`, `agent-context` (`<= 900` tokens), `public-card` (zero-PII `TASTE.public.md` + inline SVG Taste Fingerprint), and `full` `TASTE.md`.

## Quick Start (30-Second Offline Demo)

Zero GPU, zero API keys, zero personal files:

```bash
bun install --offline
bun run demo
bun run demo -- --json
```

## CLI Commands

```bash
taste init --dir ./data --project studio
taste ingest --dir ./data --project studio --modality bookmarks --file ./bookmarks.html
taste ingest --dir ./data --project studio --modality movies --file ./letterboxd-export.zip
taste worldview --dir ./data --file ./worldview.yaml
taste studio --dir ./data --project studio                  # http://127.0.0.1:4173
taste eval --dir ./data --project studio --json             # chronological 80/20 held-out eval
taste compile --dir ./data --project studio --json          # Scribe -> Miner -> Ballot -> TASTE.md
taste diff --dir ./data --project studio 1 2 --json
taste export --dir ./data --project studio --lens os-theme --out ./out
taste export --dir ./data --project studio --lens public-card --out ./out
taste export --dir ./data --project studio --lens agent-context
taste mcp --dir ./data                                      # read-only 4-tool stdio MCP server
```

## Library Subpath Exports

- `"."` — full API (`TasteStore`, `compileProjectSnapshot`, `evaluateHoldout`, `createTasteQueryService`, `startStudioServer`, `handleMcpRpc`, `runOfflineDemo`)
- `"./schema"` — canonical TypeScript types (`ItemV2`, `ReactionV2`, `ProjectV2`, `TasteCardV1`, `TasteGraphV1`, `WorldviewDeclaration`, v1.1 adapter seams)
- `"./rorschach"` — deterministic 7-dimension generative SVG stimuli & latency-weighted Bayesian Bradley-Terry inference
- `"./lenses"` — three-tier privacy redaction & target compilers (`os-theme`, `ui-design`, `ai-art`, `public-card`, `agent-context`, etc.)

## Security & Custody

- **Local-first default:** Zero outbound network calls, zero external CDNs, zero telemetry.
- **Hardened Studio (`127.0.0.1` default):** Rejects evil `Host`/`Origin` (`403`), enforces `Content-Security-Policy: default-src 'self'`, caps bodies (`256 KiB` JSON / `8 MiB` multipart `413`), and refuses non-loopback `--host` without `--auth-token`.
- **Untrusted-import firewall:** Neutralizes prompt injections, XSS, SVG/Markdown/YAML breakouts, CSV formulas, zip-bombs/zip-slip, symlink escapes, and SSRF private/loopback/metadata IPs.

## Evaluation Methodology & Limits

- **Cold-start floor (`minLabelled = 20`):** `evaluateHoldout()` in `src/engine/predict.ts` requires at least 20 non-excluded binary (`y`/`n`) reactions with vectors before running the chronological 80/20 split (`k = 7`). Below 20 labelled items, `taste eval` returns `ok: false`.
- **Lexical/tag hashing vs. neural embeddings:** Default `local-hash-256` (`vectorizeItem()` in `src/engine/vectorize.ts`) hashes modality (`0.9`), domain (`0.9`), source (`0.5`), discretized labels (`2.2`), tags (`1.8`), unigrams (`1.0`), and bigrams (`0.7`) into a normalized 256-d `Float32Array` via SHA-256. It is deterministic and zero-GPU rather than a neural embedding model; semantic similarity requires supplying external `.f32` embedding vectors.
- **Synthetic demo caveat:** `bun run demo` evaluates `taste eval` over curated synthetic fixtures (`Crafted Brutalist` vs. `Glossy SaaS`) that are linearly separable by tags and labels. Demo `liftOverChance` verifies the pipeline deterministically and should not be read as real-world generalization.

## License

MIT — see [LICENSE](./LICENSE).
