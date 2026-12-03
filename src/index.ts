// Root ESM barrel export (".") for taste-engine v1.0.
export * from "./schema/types.ts";
export * from "./schema/validate.ts";
export {
  appendJsonl,
  makeReactionId,
  readJsonl,
  resolveStoreDir,
  sha256Hex,
  TasteStore,
} from "./ledger/store.ts";
export {
  assertSafeFetchUrl,
  isPrivateOrBlockedHost,
  isPrivateOrBlockedIp,
  scrubPublicUrl,
} from "./security/ssrf.ts";
export {
  createSanitizer,
  detectPromptInjection,
  escapeCsvCell,
  escapeHtml,
  escapeMarkdownInline,
  escapeSvgText,
  sanitizeUntrustedText,
} from "./security/sanitize.ts";
export {
  buildRedactionPolicy,
  canonicalSha256,
  projectGraphForTier,
  projectTasteCardForTier,
  scrubPiiString,
} from "./security/redact.ts";
export { assertContainedPath, assertSafeRelativePath } from "./security/paths.ts";
export { buildStoredZip, DEFAULT_ZIP_BOUNDS, readZipEntries } from "./security/zip.ts";
export {
  cosine,
  deterministicKMeans,
  ensureLocalVectors,
  LOCAL_VECTOR_DIM,
  LOCAL_VECTOR_MODEL,
  LOCAL_VECTOR_SPACE,
  meanVector,
  vectorizeItem,
  vectorizeTextQuery,
} from "./engine/vectorize.ts";
export { evaluateHoldout, labelledReactions } from "./engine/predict.ts";
export { OFFLINE_SCRIBE_VERSION, runOfflineScribe } from "./engine/scribe.ts";
export { mineProjectCard, verifySnapshotCitations } from "./engine/miner.ts";
export { contrastRatio, deriveInk, hslToHex, normalizeHex, relativeLuminance } from "./engine/contrast.ts";
export {
  assertValidBallotProposals,
  DEFAULT_NEUTRAL_TOKEN_TARGET,
  generateBallotProposals,
  type DesignTokenTarget,
} from "./engine/ballot.ts";
export { commitBatchToStore, createDefaultIngestContext } from "./ingest/adapter.ts";
export { musicModalityAdapter } from "./ingest/music.ts";
export { bookmarksModalityAdapter } from "./ingest/bookmarks.ts";
export { artModalityAdapter } from "./ingest/art.ts";
export { booksModalityAdapter } from "./ingest/books.ts";
export { moviesModalityAdapter } from "./ingest/movies.ts";
export { parseRatifiedWorldviewYaml, ratifyWorldviewObject } from "./worldview/ratify.ts";
export * from "./rorschach/index.ts";
export { compileProjectSnapshot } from "./graph/compile.ts";
export { compileTasteMarkdown, estimateTokenCount } from "./graph/markdown.ts";
export { diffTasteSnapshots } from "./graph/diff.ts";
export * from "./lenses/index.ts";
export { createTasteQueryService } from "./query.ts";
export { callMcpTool, createMcpContext, handleMcpHealth, handleMcpRpc, listMcpTools } from "./mcp/server.ts";
export { startStudioServer } from "./studio/server.ts";
export { runOfflineDemo } from "./demo/fixtures.ts";
