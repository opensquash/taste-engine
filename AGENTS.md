# AGENTS.md

Contributor and coding-agent guide for `taste-engine`. See [README.md](./README.md) and [ARCHITECTURE.md](./ARCHITECTURE.md).

## Commands

Use Bun only (`bun`, never `npm`, `npx`, `node`, or `pip`):

```bash
bun install --offline
bun run typecheck
bun test
bun run demo
```

## Invariants

- **OSPS Tier 1 (`bun-tool --ui --mcp`):** Zero runtime dependencies (`"dependencies"` absent/empty). Use Bun `>= 1.4.5` and `node:*` built-ins only.
- **Supply-chain cooldown:** Keep `minimumReleaseAge = 604800` in `bunfig.toml`.
- **Only the human reacts:** Never add any MCP tool or automated job that creates, edits, or deletes explicit human `ReactionV2.verdict` rows or mutates `note.text`.
- **Citation & cold-start gates:** Keep `verifySnapshotCitations()` mandatory before writing snapshots (`cold < 30` verdicts -> `0` claims; `>= 3` unique valid reaction IDs per claim; `n < 15` -> `hypothesis`; Ballot `<= 5` WCAG AA read-only proposals).
- **Three-tier privacy & worldview boundary:** `worldview.yaml` is strictly opt-in (`ratifiedByUser: true`, `sensitivity: "private-full"`) and must never leak into `public-card`, `scoped-lens`, or default MCP responses without explicit flags.
- **Loopback, SSRF & container safety:** Bind Studio to `127.0.0.1` by default (`Host`/`Origin` `403`, `CSP: default-src 'self'`, `413` caps, non-loopback requires `--auth-token`); keep URL ingest offline queue-only by default; keep `Dockerfile` digest-pinned and non-root (`1000:1000`).
- **CLI contract:** Exit `0` (ok / `--help` / `--version`), `1` (runtime/validation fail), `2` (usage error); support `--json` on inspect/query/diff/eval/export/compile commands.
- **AI surface:** Keep this file `<= 120` lines; keep `.agents/skills/taste-engine/SKILL.md`, `server.json`, and `llms.txt` in sync; never add banned AI shims (`CLAUDE.md`, `.claude/`, `.github/copilot-instructions.md`).
