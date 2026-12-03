export type PrivacyTier = "public-card" | "scoped-lens" | "private-full";

export const PRIVACY_TIER_RANK: Readonly<Record<PrivacyTier, number>> = {
  "public-card": 0,
  "scoped-lens": 1,
  "private-full": 2,
};

export type LedgerModality =
  | "image"
  | "audio"
  | "video"
  | "text"
  | "web"
  | "object"
  | "place"
  | "other";

export type SignalModalityId =
  | "music"
  | "bookmarks"
  | "rorschach"
  | "art"
  | "books"
  | "movies"
  | "worldview";

export const ALL_SIGNAL_MODALITIES: readonly SignalModalityId[] = [
  "music",
  "bookmarks",
  "rorschach",
  "art",
  "books",
  "movies",
  "worldview",
];

export type SensibilityAxisId =
  | "structural_density"
  | "ornament_vs_restraint"
  | "emotional_temperature"
  | "craft_vs_gloss"
  | "temporal_pacing"
  | "contrast_sharpness"
  | "symmetry_vs_tension"
  | "canonical_vs_esoteric"
  | "ambiguity_tolerance"
  | "playfulness_vs_gravity";

export const SENSIBILITY_AXIS_META: Readonly<
  Record<SensibilityAxisId, { readonly negative: string; readonly positive: string; readonly label: string }>
> = {
  structural_density: { negative: "gallery whitespace", positive: "cockpit density", label: "Structural Density" },
  ornament_vs_restraint: { negative: "stripped restraint", positive: "ornate detail", label: "Ornament vs. Restraint" },
  emotional_temperature: { negative: "cool / clinical", positive: "warm / visceral", label: "Emotional Temperature" },
  craft_vs_gloss: { negative: "raw unpolished", positive: "glossy commercial", label: "Craft vs. Gloss (Non-Monotonic)" },
  temporal_pacing: { negative: "slow / contemplative", positive: "kinetic / instant", label: "Temporal Pacing" },
  contrast_sharpness: { negative: "soft / diffused", positive: "razor high-contrast", label: "Contrast Sharpness" },
  symmetry_vs_tension: { negative: "classical symmetry", positive: "asymmetric tension", label: "Symmetry vs. Tension" },
  canonical_vs_esoteric: { negative: "accessible canon", positive: "deep-cut esoteric", label: "Canonical vs. Esoteric" },
  ambiguity_tolerance: { negative: "explicit / resolved", positive: "polysemous / open", label: "Ambiguity Tolerance" },
  playfulness_vs_gravity: { negative: "austere / grave", positive: "playful / wry", label: "Playfulness vs. Gravity" },
};

export const ALL_SENSIBILITY_AXES: readonly SensibilityAxisId[] = Object.keys(
  SENSIBILITY_AXIS_META,
) as SensibilityAxisId[];

export type Valence = "affinity" | "anti-taste" | "frontier";

export interface RepresentationRef {
  readonly space: "local-feature" | "text" | "image" | "audio";
  readonly model: string;
  readonly dim: number;
  readonly ref: string;
  readonly sha256?: string;
}

export interface ItemV2 {
  readonly id: string;
  readonly modality: LedgerModality;
  readonly signalDomain: SignalModalityId;
  readonly source: string;
  readonly projects: readonly string[];
  readonly title?: string;
  readonly by?: string;
  readonly origin?: string;
  readonly media?: {
    readonly local?: string;
    readonly mime?: string;
    readonly sha256?: string;
    readonly previewAudio?: string;
  };
  readonly text?: string;
  readonly caption?: string;
  readonly labels?: Readonly<Record<string, string | number | boolean>>;
  readonly embeddings?: readonly RepresentationRef[];
  readonly added_at: string;
  readonly supersedes_item?: string;
}

export interface ReactionNote {
  readonly text: string;
  readonly via: "typed" | "voice" | "none";
  readonly audio?: string | null;
  readonly stt_ms?: number | null;
  readonly stt_error?: string | null;
}

export interface ReactionV2 {
  readonly id: string;
  readonly item_id: string;
  readonly project: string;
  readonly session: string;
  readonly ts: string;
  readonly shown_at?: string | null;
  readonly dwell_ms?: number | null;
  readonly verdict: "y" | "n" | "m" | null;
  readonly intensity?: number | null;
  readonly note?: ReactionNote;
  readonly tags: readonly string[];
  readonly pair?: {
    readonly other_item_id: string;
    readonly choice: "prefer_a" | "prefer_b" | "reject_both";
  };
  readonly excluded?: boolean;
  readonly supersedes?: string;
}

export interface CaptionRowV2 {
  readonly item_id: string;
  readonly caption: string;
  readonly model: string;
  readonly ts: string;
}

export interface TagRowV2 {
  readonly reaction_id: string;
  readonly item_id: string;
  readonly project: string;
  readonly scribe_version: string;
  readonly ts: string;
  readonly tags: readonly string[];
  readonly corrected?: string;
  readonly correction_confidence?: number;
  readonly verdict_inferred?: {
    readonly value: "y" | "n" | "m";
    readonly confidence: number;
    readonly by: string;
  };
  readonly suspicious: boolean;
  readonly suspicious_reason?: string;
  readonly model: string;
}

export interface ProjectV2 {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly modalities: readonly LedgerModality[];
  readonly consumers: readonly string[];
  readonly created_at: string;
}

export interface ModalityBreakdown {
  readonly n: number;
  readonly centroid: number;
  readonly knn7: number;
  readonly majorityBaseline: number;
}

export interface HoldoutEvalRow {
  readonly item_id: string;
  readonly modality: string;
  readonly truth: "y" | "n";
  readonly centroid: "y" | "n";
  readonly knn: "y" | "n";
}

export interface HoldoutEvalResult {
  readonly ok: boolean;
  readonly reason?: string;
  readonly project: string;
  readonly space: "local-feature" | "text" | "image" | "audio";
  readonly model: string;
  readonly evaluatedAt: string;
  readonly nLabelled: number;
  readonly nTrain: number;
  readonly nTest: number;
  readonly accuracy?: {
    readonly centroid: number;
    readonly knn7: number;
    readonly majorityBaseline: number;
    readonly liftOverChance: number;
  };
  readonly byModality?: Readonly<Record<string, ModalityBreakdown>>;
  readonly rows?: readonly HoldoutEvalRow[];
}

export interface VectorPrototypeSpec {
  readonly space: string;
  readonly model: string;
  readonly dim: number;
  readonly centroid?: string;
  readonly yes_prototypes?: readonly string[];
  readonly no_prototypes?: readonly string[];
  readonly sha256: Readonly<Record<string, string>>;
}

export interface AxisBin {
  readonly range: string;
  readonly n: number;
  readonly yes_rate: number;
}

export interface BinnedAxisSpec {
  readonly name: string;
  readonly nonMonotonic: boolean;
  readonly bins: readonly AxisBin[];
}

export interface MinerClaim {
  readonly id: string;
  readonly text: string;
  readonly evidence: readonly string[];
  readonly counter_evidence: readonly string[];
  readonly n: number;
  readonly strength: number;
  readonly status: "finding" | "hypothesis";
}

export interface BallotAaCheck {
  readonly fg: string;
  readonly bg: string;
  readonly mode: "dark" | "light";
  readonly role: "text" | "chrome";
  readonly threshold: 4.5 | 3.0;
  readonly currentRatio: number;
  readonly proposedRatio: number;
  readonly passesAa: true;
}

export interface BallotProposal {
  readonly status: "ballot";
  readonly consumer: string;
  readonly kind: "change" | "affirmation";
  readonly token: string;
  readonly currentValue: string;
  readonly proposedValue: string;
  readonly rationale: string;
  readonly evidence: {
    readonly claimIds: readonly string[];
    readonly reactionIds: readonly string[];
    readonly n: number;
  };
  readonly aaCheck: BallotAaCheck;
}

export interface TasteCardV1 {
  readonly schema: "taste-card/1";
  readonly project: string;
  readonly version: number;
  readonly kind: "cold" | "full";
  readonly tier: PrivacyTier;
  readonly created_at: string;
  readonly based_on: {
    readonly reactions: number;
    readonly items: number;
    readonly ledger_sha256: string;
    readonly models: Readonly<Record<string, string>>;
  };
  readonly validation?: {
    readonly heldout_accuracy: number;
    readonly chance: number;
    readonly n_heldout: number;
    readonly by_modality?: Readonly<Record<string, ModalityBreakdown>>;
  };
  readonly vectors: readonly VectorPrototypeSpec[];
  readonly axes: readonly BinnedAxisSpec[];
  readonly claims: readonly MinerClaim[];
  readonly vocabulary: { readonly yes: readonly string[]; readonly no: readonly string[] };
  readonly exemplars: { readonly yes: readonly string[]; readonly no: readonly string[] };
  readonly drift: readonly string[];
  readonly open_questions: readonly string[];
  readonly proposals: readonly BallotProposal[];
  readonly how_to_use: string;
}

export interface EvidenceRef {
  readonly id: string;
  readonly modality: SignalModalityId;
  readonly valence: Valence;
  readonly label: string;
  readonly weight: number;
  readonly tier: PrivacyTier;
  readonly observedAt?: string;
}

export interface SensibilityAxis {
  readonly id: SensibilityAxisId;
  readonly poles: { readonly negative: string; readonly positive: string };
  readonly score: number;
  readonly uncertainty: number;
  readonly confidence: number;
  readonly sampleSize: number;
  readonly nonMonotonicPeak?: "raw" | "crafted" | "glossy" | "none";
  readonly modalitiesContributing: readonly SignalModalityId[];
  readonly evidenceRefs: readonly EvidenceRef[];
  readonly antiSignals: readonly EvidenceRef[];
  readonly userOverride?: {
    readonly score: number;
    readonly note: string;
    readonly ratifiedAt: string;
  };
}

export interface WorldviewDeclaration {
  readonly schemaVersion: 1;
  readonly sensitivity: "private-full";
  readonly ratifiedByUser: true;
  readonly ratifiedAt: string;
  readonly epistemicPostures: readonly { readonly posture: string; readonly note?: string }[];
  readonly traditionsAndAnchors: readonly {
    readonly tradition: string;
    readonly relationship: "practicing" | "formative" | "dialogue" | "aesthetic-resonance" | "custom";
    readonly anchorTexts: readonly string[];
    readonly note?: string;
  }[];
  readonly ethicalCommitments: readonly {
    readonly commitment: string;
    readonly practicalExpression?: string;
  }[];
  readonly rhetoricalRedLines: readonly {
    readonly pattern: string;
    readonly reason?: string;
  }[];
  readonly productiveTensions: readonly {
    readonly poleA: string;
    readonly poleB: string;
    readonly synthesisNote: string;
  }[];
}

export interface DomainSignature {
  readonly topClusters: readonly { readonly name: string; readonly weight: number; readonly sampleSize: number }[];
  readonly antiClusters: readonly { readonly name: string; readonly weight: number; readonly sampleSize: number }[];
  readonly frontierClusters: readonly { readonly name: string; readonly weight: number }[];
  readonly behavioralNotes: readonly string[];
}

export interface DerivedVisualTokens {
  readonly luminancePole: "void-dark" | "warm-paper" | "brutalist-bw" | "balanced-neutral";
  readonly accentHueDeg: number;
  readonly chromaLevel: number;
  readonly contrastRatioTarget: number;
  readonly surfaceStyle: "hairline-wireframe" | "sharp-slab" | "analog-grain" | "frosted-layer";
  readonly typographicVoice: "grotesque" | "technical-mono" | "literary-serif" | "expressive-display";
  readonly motionProfile: "instant-snap" | "damped-spring" | "quiet-stillness";
  readonly densityStepPx: number;
  readonly borderRadiusPx: number;
}

export interface TasteGraphV1 {
  readonly schemaVersion: 1;
  readonly snapshotId: string;
  readonly project: string;
  readonly generatedAt: string;
  readonly tier: PrivacyTier;
  readonly coverage: {
    readonly presentModalities: readonly SignalModalityId[];
    readonly missingModalities: readonly SignalModalityId[];
    readonly perModalityCounts: Readonly<Record<SignalModalityId, number>>;
  };
  readonly validation?: {
    readonly centroid: number;
    readonly knn7: number;
    readonly majorityBaseline: number;
    readonly liftOverChance: number;
    readonly nHeldout: number;
  };
  readonly provenance: {
    readonly ledgerSha256: string;
    readonly evidenceIndex: readonly EvidenceRef[];
    readonly rorschachTrialCount: number;
    readonly rorschachLogSha256?: string;
    readonly sanitizationWarnings: Readonly<Record<string, number>>;
  };
  readonly taxonomy: Readonly<Partial<Record<SignalModalityId, DomainSignature>>> & {
    readonly visualTokens?: DerivedVisualTokens;
  };
  readonly sensibility: {
    readonly axes: readonly SensibilityAxis[];
    readonly antiTasteRules: readonly EvidenceRef[];
    readonly frontierCuriosities: readonly EvidenceRef[];
  };
  readonly temporal: {
    readonly windowStart?: string;
    readonly windowEnd?: string;
    readonly parentSnapshotId?: string;
  };
  readonly worldview?: WorldviewDeclaration;
  readonly integrity: {
    readonly canonicalSha256: string;
  };
}

export interface TasteDiffV1 {
  readonly olderSnapshotId: string;
  readonly newerSnapshotId: string;
  readonly project: string;
  readonly reactionDelta: number;
  readonly centroidCosineShift?: number;
  readonly bedrockAxes: readonly { readonly id: SensibilityAxisId; readonly score: number; readonly delta: number }[];
  readonly risingAxes: readonly { readonly id: SensibilityAxisId; readonly from: number; readonly to: number; readonly delta: number }[];
  readonly fadingAxes: readonly { readonly id: SensibilityAxisId; readonly from: number; readonly to: number; readonly delta: number }[];
  readonly newAntiTaste: readonly string[];
  readonly newClusters: readonly string[];
  readonly droppedClusters: readonly string[];
  readonly promotedFindings: readonly string[];
}

export type RorschachDimension =
  | "spatial_density"
  | "chromatic_tension"
  | "surface_tactility"
  | "typographic_voice"
  | "motion_physics"
  | "polish_curve"
  | "symmetry_vs_tension";

export const ALL_RORSCHACH_DIMENSIONS: readonly RorschachDimension[] = [
  "spatial_density",
  "chromatic_tension",
  "surface_tactility",
  "typographic_voice",
  "motion_physics",
  "polish_curve",
  "symmetry_vs_tension",
];

export type RorschachChoice = "prefer_a" | "prefer_b" | "reject_both" | "skip";

export interface StimulusSpec {
  readonly stimulusId: string;
  readonly dimension: RorschachDimension;
  readonly seed: number;
  readonly features: Readonly<Record<string, number>>;
  readonly traitTags: readonly string[];
  readonly polishBin?: "raw" | "crafted" | "glossy";
  readonly label: string;
}

export interface RorschachTrial {
  readonly schemaVersion: 1;
  readonly trialId: string;
  readonly project: string;
  readonly stimulusA: StimulusSpec;
  readonly stimulusB: StimulusSpec;
  readonly choice: RorschachChoice;
  readonly latencyMs: number;
  readonly recordedAt: string;
}

export interface AxisSignalObservation {
  readonly axis: SensibilityAxisId;
  readonly direction: number;
  readonly weight: number;
  readonly modality: SignalModalityId;
  readonly evidence: EvidenceRef;
}

export interface NormalizedModalityBatch {
  readonly modality: SignalModalityId;
  readonly formatName: string;
  readonly items: readonly ItemV2[];
  readonly reactions: readonly ReactionV2[];
  readonly signature: DomainSignature;
  readonly axisSignals: readonly AxisSignalObservation[];
  readonly evidence: readonly EvidenceRef[];
  readonly warnings: Readonly<Record<string, number>>;
}

export interface SanitizerResult {
  readonly text: string;
  readonly suspicious: boolean;
  readonly reasons: readonly string[];
  readonly warnings: Readonly<Record<string, number>>;
}

export interface Sanitizer {
  sanitizeText(raw: string, maxLen?: number): SanitizerResult;
  sanitizeUrl(raw: string): { readonly url: string | null; readonly droppedReason?: string };
}

export interface IngestContext {
  readonly project: string;
  readonly session?: string;
  readonly now?: string;
  readonly sanitize: Sanitizer;
}

export interface ModalityAdapter<TRawInput = unknown> {
  readonly id: SignalModalityId;
  readonly formatName: string;
  canHandle(input: TRawInput): boolean;
  ingest(input: TRawInput, ctx: IngestContext): NormalizedModalityBatch;
}

export interface SpotifyArchiverV1Snapshot {
  readonly manifest: { readonly schemaVersion: 1; readonly source: string; readonly createdAt: string };
  readonly library?: {
    readonly savedTracks?: readonly {
      readonly id?: string;
      readonly name: string;
      readonly artists: readonly string[];
      readonly addedAt?: string;
      readonly genres?: readonly string[];
    }[];
  };
  readonly playlists?: readonly {
    readonly id: string;
    readonly name: string;
    readonly trackCount: number;
    readonly tracks: readonly { readonly name: string; readonly artists: readonly string[] }[];
  }[];
  readonly taste?: {
    readonly topArtists?: readonly {
      readonly name: string;
      readonly genres?: readonly string[];
      readonly popularity?: number;
    }[];
  };
  readonly history_summary?: {
    readonly totalPlays?: number;
    readonly topArtists?: readonly {
      readonly name: string;
      readonly plays: number;
      readonly msPlayed: number;
      readonly skipRate?: number;
    }[];
    readonly hourlyHistogram?: readonly number[];
  };
}

export type LensName =
  | "os-theme"
  | "ui-design"
  | "web-profile"
  | "brand-kit"
  | "ai-art"
  | "media-discovery"
  | "writing-thought"
  | "agent-context"
  | "public-card"
  | "full";

export interface RedactionPolicy {
  readonly targetTier: PrivacyTier;
  readonly allowWorldview: boolean;
  readonly allowPublicWorldview: boolean;
  readonly dropPrivateUrlsAndEmails: true;
  readonly dropRawFilenames: boolean;
}

export interface ExportOptions {
  readonly lens: LensName;
  readonly includeWorldview?: boolean;
  readonly allowPublicWorldview?: boolean;
  readonly maxTokens?: number;
}

export interface TasteMarkdownDocument {
  readonly frontmatter: {
    readonly schemaVersion: 1;
    readonly tier: PrivacyTier;
    readonly project: string;
    readonly generatedAt: string;
    readonly modalities: readonly SignalModalityId[];
    readonly heldoutAccuracy: number | null;
    readonly sha256: string;
  };
  readonly markdown: string;
  readonly estimatedTokens: number;
}

export interface CompiledArtifact {
  readonly lens: LensName;
  readonly tier: PrivacyTier;
  readonly files: Readonly<Record<string, string>>;
  readonly metadata: {
    readonly graphSha256: string;
    readonly estimatedTokens: number;
    readonly worldviewIncluded: boolean;
    readonly redactedFieldCount: number;
  };
}

export interface TargetCompiler {
  readonly lens: LensName;
  readonly defaultTier: PrivacyTier;
  compile(graph: TasteGraphV1, card: TasteCardV1, opts: ExportOptions): CompiledArtifact;
}

export interface SimilarResult {
  readonly id: string;
  readonly modality: LedgerModality;
  readonly signalDomain: SignalModalityId;
  readonly title: string;
  readonly by: string;
  readonly match: number;
  readonly fit: number | null;
}

export interface TasteQueryService {
  listProjects(): readonly ProjectV2[];
  getLatestTasteCard(project: string, opts?: { readonly tier?: PrivacyTier; readonly includeWorldview?: boolean }): TasteCardV1 | null;
  getLatestGraph(project: string, opts?: { readonly tier?: PrivacyTier; readonly includeWorldview?: boolean }): TasteGraphV1 | null;
  findSimilar(project: string, itemOrText: string, k?: number): readonly SimilarResult[];
  queueIngest(input: {
    readonly project: string;
    readonly text?: string;
    readonly url?: string;
    readonly title?: string;
    readonly allowFetch?: boolean;
  }): Promise<{ readonly item: ItemV2; readonly duplicate: boolean }>;
  evaluateHoldout(project: string, opts?: { readonly k?: number }): HoldoutEvalResult;
  exportLens(project: string, opts: ExportOptions): CompiledArtifact;
  diffSnapshots(older: TasteGraphV1, newer: TasteGraphV1, olderCard?: TasteCardV1 | null, newerCard?: TasteCardV1 | null): TasteDiffV1;
}

/** v1.1 opt-in power-adapter seams (zero live network or GPU code wired into v1.0). */
export interface EmbeddingProvider {
  readonly model: string;
  readonly dim: number;
  embed(texts: readonly string[]): Promise<readonly Float32Array[]>;
}

export interface VlmCaptionProvider {
  readonly model: string;
  caption(imageBytes: Uint8Array, mime: string): Promise<string>;
}

export interface SttProvider {
  readonly model: string;
  transcribe(audioBytes: Uint8Array, mime: string): Promise<string>;
}

export interface MetadataEnricher {
  readonly id: string;
  readonly modality: SignalModalityId;
  readonly maxRequestsPerSecond: number;
  enrich(
    batch: NormalizedModalityBatch,
    opts: { readonly cacheDir: string; readonly userAgent: string },
  ): Promise<NormalizedModalityBatch>;
}
