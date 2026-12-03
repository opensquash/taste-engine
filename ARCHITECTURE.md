# Architecture (`taste-engine` v1.0)

`taste-engine` is a zero-runtime-dependency Bun/TypeScript engine (`OSPS Tier 1 bun-tool --ui --mcp`, MIT) organized around strict separation between immutable human evidence, skeptical deterministic synthesis, provable privacy redaction, and read-only consumer surfaces.

## Module Map

| Layer | Paths | Responsibility |
|---|---|---|
| **Schemas & Contracts** | `schemas/*.json`, `src/schema/types.ts`, `src/schema/validate.ts` | JSON Schema Draft 2020-12 definitions and runtime invariant checks for `ItemV2`, `ReactionV2`, `ProjectV2`, `TasteCardV1`, `TasteGraphV1`, `WorldviewDeclaration`, and v1.1 adapter seams (`EmbeddingProvider`, `VlmCaptionProvider`, `SttProvider`, `MetadataEnricher`). |
| **Append-Only Ledger** | `src/ledger/store.ts` | Append-only JSONL persistence (`items.v2.jsonl`, `reactions.v2.jsonl`, `captions.v2.jsonl`, `tags.v2.jsonl`, `rorschach-trials.v1.jsonl`, `projects.v2.json`), `supersedes` resolution, project-scoped lenses, and rebuildable `.f32` vector storage under realpath containment. |
| **Security & Redaction** | `src/security/sanitize.ts`, `redact.ts`, `ssrf.ts`, `zip.ts`, `paths.ts` | Prompt-injection firewall, HTML/SVG/Markdown/YAML/CSV escaping, URL/PII/IP scrubbing, three-tier projector (`public-card < scoped-lens < private-full`), bounded zero-dep PKZIP reader (`inflateRawSync`), symlink/traversal guards, and SSRF private-IP/DNS blocklist. |
| **Disciplined Engine Roles** | `src/engine/vectorize.ts`, `predict.ts`, `scribe.ts`, `miner.ts`, `contrast.ts`, `ballot.ts` | Zero-GPU `256`-d signed feature hashing, chronological 80/20 held-out evaluator, non-destructive offline Scribe, citation-enforced Skeptical Miner (`cold < 30`, `>= 3` citations, `n < 15` `hypothesis`, non-monotonic axes), and read-only WCAG AA Ballot proposer (`<= 5` proposals, `>= 4.5:1` text / `>= 3.0:1` chrome). |
| **Seven-Modality Ingestion** | `src/ingest/*.ts`, `src/rorschach/*.ts`, `src/worldview/ratify.ts` | Zero-key offline parsers (`spotify-archiver` v1 + Spotify GDPR, Netscape/Raindrop/Are.na/Markdown bookmarks, visual art boards, Goodreads/StoryGraph CSV, Letterboxd ZIP/CSV), 7-dimension deterministic SVG Rorschach generator + latency-weighted Bayesian Bradley-Terry updater, and strictly opt-in `private-full` `worldview.yaml` ratification. |
| **Graph & Target Compilers** | `src/graph/*.ts`, `src/lenses/*.ts` | 4-layer `TasteGraphV1` + `TasteCardV1` compiler, canonical YAML-frontmatter `TASTE.md`, temporal `diff`, and privacy-tiered target compilers (`os-theme`, `ui-design`/`web-profile`, `ai-art`, `media-discovery`, `writing-thought`, `agent-context <= 900` tokens, `public-card` + SVG Taste Fingerprint, `full`). |
| **Interactive & Agent Surfaces** | `src/studio/*.ts`, `src/mcp/server.ts`, `scripts/mcp-stdio.ts`, `src/query.ts`, `src/cli.ts` | Hardened `127.0.0.1` Quiet Room Studio (`Host`/`Origin` `403`, strict CSP, `413` caps, `/board`, `/snapshots`), read-only 4-tool MCP JSON-RPC 2.0 server (*"only the human reacts"*), shared `TasteQueryService`, and 12-verb executable CLI. |

## Core Invariants

1. **Only the human reacts:** No agent, Scribe, Miner, Ballot, or MCP call may create, edit, or delete an explicit human `ReactionV2.verdict` or mutate `note.text`.
2. **Evidence before claims:** Miner halts via `verifySnapshotCitations()` if any cold snapshot emits claims, any claim cites `< 3` unique valid reaction IDs, or any `n < 15` claim is not marked `"hypothesis"`.
3. **Zero silent leaks:** `projectGraphForTier()` strips `worldview` and `private-full` records before any non-`full` compiler or default MCP response runs.
4. **Zero runtime dependencies:** Bun `>= 1.4.5` + `node:*` built-ins only (`bunfig.toml` enforces `minimumReleaseAge = 604800`).
