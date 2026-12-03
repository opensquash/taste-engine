import { makeReactionId, sha256Hex } from "../ledger/store.ts";
import type {
  AxisSignalObservation,
  EvidenceRef,
  IngestContext,
  ItemV2,
  ModalityAdapter,
  NormalizedModalityBatch,
  ReactionV2,
  SpotifyArchiverV1Snapshot,
} from "../schema/types.ts";
import { mergeWarningCounts } from "../security/sanitize.ts";
import { makeEvidenceRef, topEntries } from "./adapter.ts";

export interface RawSpotifyGdprBundle {
  readonly yourLibrary?: {
    readonly tracks?: readonly { readonly artist: string; readonly album?: string; readonly track: string }[];
  };
  readonly playlists?: readonly {
    readonly name: string;
    readonly items?: readonly { readonly track?: { readonly trackName?: string; readonly artistName?: string } }[];
  }[];
  readonly streamingHistory?: readonly {
    readonly ts?: string;
    readonly endTime?: string;
    readonly ms_played?: number;
    readonly msPlayed?: number;
    readonly master_metadata_track_name?: string | null;
    readonly master_metadata_album_artist_name?: string | null;
    readonly trackName?: string;
    readonly artistName?: string;
    readonly skipped?: boolean | null;
    // Allowlisted parser deliberately ignores ip_addr_decrypted, username, platform, email, conn_country
  }[];
}

export type MusicIngestInput =
  | { readonly kind: "spotify-archiver-v1"; readonly snapshot: SpotifyArchiverV1Snapshot }
  | { readonly kind: "spotify-gdpr"; readonly bundle: RawSpotifyGdprBundle };

const GENRE_AXIS_MAP: ReadonlyArray<{
  readonly re: RegExp;
  readonly axis: AxisSignalObservation["axis"];
  readonly dir: number;
}> = [
  { re: /\b(?:ambient|drone|minimal|modern classical|dub|post-rock)\b/i, axis: "temporal_pacing", dir: -0.75 },
  { re: /\b(?:drum and bass|jungle|breakcore|punk|hardcore|techno|idm|metal)\b/i, axis: "temporal_pacing", dir: 0.75 },
  { re: /\b(?:noise|industrial|lo-fi|tape|shoegaze|post-punk|krautrock)\b/i, axis: "craft_vs_gloss", dir: -0.45 },
  { re: /\b(?:hyperpop|glossy pop|edm|mainstream pop|stadium)\b/i, axis: "craft_vs_gloss", dir: 0.8 },
  { re: /\b(?:jazz|chamber|acoustic|folk|soul|bossa|americana)\b/i, axis: "emotional_temperature", dir: 0.65 },
  { re: /\b(?:coldwave|darkwave|minimal techno|electro|synth|glitch)\b/i, axis: "emotional_temperature", dir: -0.6 },
  { re: /\b(?:avant|experimental|microtonal|free jazz|outsider|math rock|dub techno)\b/i, axis: "canonical_vs_esoteric", dir: 0.85 },
  { re: /\b(?:baroque|orchestral|prog|symphonic)\b/i, axis: "ornament_vs_restraint", dir: 0.65 },
];

function isArchiverSnapshot(input: unknown): input is { readonly kind: "spotify-archiver-v1"; readonly snapshot: SpotifyArchiverV1Snapshot } {
  return Boolean(
    input &&
      typeof input === "object" &&
      (input as Record<string, unknown>).kind === "spotify-archiver-v1" &&
      (input as { snapshot?: { manifest?: { schemaVersion?: number } } }).snapshot?.manifest?.schemaVersion === 1,
  );
}

function isGdprBundle(input: unknown): input is { readonly kind: "spotify-gdpr"; readonly bundle: RawSpotifyGdprBundle } {
  return Boolean(
    input && typeof input === "object" && (input as Record<string, unknown>).kind === "spotify-gdpr",
  );
}

export const musicModalityAdapter: ModalityAdapter<MusicIngestInput> = {
  id: "music",
  formatName: "spotify-archiver-v1 + spotify-gdpr",
  canHandle(input: unknown): boolean {
    return isArchiverSnapshot(input) || isGdprBundle(input);
  },
  ingest(input: MusicIngestInput, ctx: IngestContext): NormalizedModalityBatch {
    const now = ctx.now ?? new Date().toISOString();
    const warnings: Record<string, number> = {};
    const items: ItemV2[] = [];
    const reactions: ReactionV2[] = [];
    const evidence: EvidenceRef[] = [];
    const axisSignals: AxisSignalObservation[] = [];

    const affinityClusters = new Map<string, { weight: number; count: number }>();
    const antiClusters = new Map<string, { weight: number; count: number }>();
    const frontierClusters = new Map<string, { weight: number; count: number }>();
    const behavioralNotes: string[] = [];

    const bumpCluster = (
      map: Map<string, { weight: number; count: number }>,
      name: string,
      weight: number,
    ) => {
      const clean = ctx.sanitize.sanitizeText(name, 80);
      mergeWarningCounts(warnings, clean.warnings);
      if (!clean.text || clean.suspicious) return;
      const cur = map.get(clean.text) ?? { weight: 0, count: 0 };
      cur.weight += weight;
      cur.count += 1;
      map.set(clean.text, cur);
    };

    const projectGenreSignals = (genreRaw: string, valence: "affinity" | "anti-taste", weight: number) => {
      const clean = ctx.sanitize.sanitizeText(genreRaw, 80);
      mergeWarningCounts(warnings, clean.warnings);
      if (!clean.text || clean.suspicious) return;
      if (valence === "affinity") bumpCluster(affinityClusters, clean.text, weight);
      else bumpCluster(antiClusters, clean.text, weight);

      const ev = makeEvidenceRef({
        modality: "music",
        valence,
        label: `Music genre: ${clean.text}`,
        weight: Math.min(1, weight),
        tier: "public-card",
        observedAt: now,
      });
      evidence.push(ev);

      for (const mapping of GENRE_AXIS_MAP) {
        if (mapping.re.test(clean.text)) {
          axisSignals.push({
            axis: mapping.axis,
            direction: valence === "affinity" ? mapping.dir : -mapping.dir,
            weight: Math.min(1, weight),
            modality: "music",
            evidence: ev,
          });
        }
      }
    };

    let seq = 0;

    if (input.kind === "spotify-archiver-v1") {
      const snap = input.snapshot;
      const seenArtists = new Set<string>();

      for (const artist of snap.taste?.topArtists ?? []) {
        const cleanName = ctx.sanitize.sanitizeText(artist.name, 100);
        mergeWarningCounts(warnings, cleanName.warnings);
        if (!cleanName.text || cleanName.suspicious) continue;
        seenArtists.add(cleanName.text.toLowerCase());
        const pop = artist.popularity ?? 50;
        const esotericDir = pop < 45 ? 0.7 : pop > 78 ? -0.5 : 0.1;
        const ev = makeEvidenceRef({
          modality: "music",
          valence: "affinity",
          label: `Top artist: ${cleanName.text}`,
          weight: 0.8,
          tier: "scoped-lens",
          observedAt: snap.manifest.createdAt,
        });
        evidence.push(ev);
        if (Math.abs(esotericDir) >= 0.4) {
          axisSignals.push({
            axis: "canonical_vs_esoteric",
            direction: esotericDir,
            weight: 0.6,
            modality: "music",
            evidence: ev,
          });
        }
        for (const g of artist.genres ?? []) {
          projectGenreSignals(g, "affinity", 0.75);
        }
      }

      for (const pl of snap.playlists ?? []) {
        const plClean = ctx.sanitize.sanitizeText(pl.name, 100);
        mergeWarningCounts(warnings, plClean.warnings);
        if (plClean.suspicious) continue;
        bumpCluster(affinityClusters, `playlist:${plClean.text.toLowerCase()}`, 0.45);
      }

      for (const track of snap.library?.savedTracks ?? []) {
        const titleClean = ctx.sanitize.sanitizeText(track.name, 140);
        const artistClean = ctx.sanitize.sanitizeText(track.artists.join(", "), 120);
        mergeWarningCounts(warnings, titleClean.warnings);
        mergeWarningCounts(warnings, artistClean.warnings);
        if (!titleClean.text || titleClean.suspicious || artistClean.suspicious) continue;

        const id = `music-${sha256Hex(`${artistClean.text}|${titleClean.text}`).slice(0, 12)}`;
        const genres = (track.genres ?? [])
          .map((g) => ctx.sanitize.sanitizeText(g, 60))
          .filter((g) => !g.suspicious && g.text)
          .map((g) => g.text);
        items.push({
          id,
          modality: "audio",
          signalDomain: "music",
          source: "spotify-archiver",
          projects: [ctx.project],
          title: titleClean.text,
          by: artistClean.text,
          labels: {
            ...(genres[0] ? { genre: genres[0] } : {}),
            conviction: "saved",
          },
          added_at: track.addedAt ?? now,
        });
        reactions.push({
          id: makeReactionId(`${now}|${ctx.project}|${id}|${seq++}`),
          item_id: id,
          project: ctx.project,
          session: ctx.session ?? "ingest-music",
          ts: track.addedAt ?? now,
          verdict: "y",
          tags: genres.map((g) => g.toLowerCase()),
        });
        for (const g of genres) projectGenreSignals(g, "affinity", 0.55);
      }

      const hist = snap.history_summary;
      if (hist?.topArtists) {
        for (const a of hist.topArtists) {
          const cleanName = ctx.sanitize.sanitizeText(a.name, 100);
          mergeWarningCounts(warnings, cleanName.warnings);
          if (!cleanName.text || cleanName.suspicious) continue;
          const skipRate = a.skipRate ?? 0;
          if (skipRate >= 0.55 && a.plays >= 3) {
            bumpCluster(antiClusters, cleanName.text, 0.85);
            const ev = makeEvidenceRef({
              modality: "music",
              valence: "anti-taste",
              label: `High skip-rate artist (${Math.round(skipRate * 100)}% skipped): ${cleanName.text}`,
              weight: 0.85,
              tier: "scoped-lens",
              observedAt: now,
            });
            evidence.push(ev);
          } else if (a.plays >= 8) {
            bumpCluster(affinityClusters, cleanName.text, Math.min(1.0, a.plays / 20));
            const ev = makeEvidenceRef({
              modality: "music",
              valence: "affinity",
              label: `Repeat-cycle artist (${a.plays} plays): ${cleanName.text}`,
              weight: Math.min(1.0, 0.5 + a.plays / 40),
              tier: "scoped-lens",
              observedAt: now,
            });
            evidence.push(ev);
          } else if (a.plays >= 2 && !seenArtists.has(cleanName.text.toLowerCase())) {
            bumpCluster(frontierClusters, cleanName.text, 0.4);
          }
        }
      }

      if (hist?.hourlyHistogram && hist.hourlyHistogram.length === 24) {
        const total = hist.hourlyHistogram.reduce((acc, n) => acc + n, 0);
        const nocturnal =
          (hist.hourlyHistogram[22] ?? 0) +
          (hist.hourlyHistogram[23] ?? 0) +
          (hist.hourlyHistogram[0] ?? 0) +
          (hist.hourlyHistogram[1] ?? 0) +
          (hist.hourlyHistogram[2] ?? 0) +
          (hist.hourlyHistogram[3] ?? 0);
        if (total > 0 && nocturnal / total >= 0.35) {
          behavioralNotes.push(`Nocturnal listening cadence (${Math.round((nocturnal / total) * 100)}% between 22:00-03:59)`);
          const ev = makeEvidenceRef({
            modality: "music",
            valence: "affinity",
            label: "Nocturnal listening cadence",
            weight: 0.7,
            tier: "public-card",
            observedAt: now,
          });
          evidence.push(ev);
          axisSignals.push({
            axis: "contrast_sharpness",
            direction: 0.35,
            weight: 0.45,
            modality: "music",
            evidence: ev,
          });
        }
      }
    } else {
      // Raw Spotify GDPR privacy export (strict allowlist: drops ip_addr_decrypted, email, username, device IDs)
      const bundle = input.bundle;
      for (const pl of bundle.playlists ?? []) {
        const plClean = ctx.sanitize.sanitizeText(pl.name, 100);
        mergeWarningCounts(warnings, plClean.warnings);
        if (!plClean.suspicious && plClean.text) {
          bumpCluster(affinityClusters, `playlist:${plClean.text.toLowerCase()}`, 0.4);
        }
      }

      for (const t of bundle.yourLibrary?.tracks ?? []) {
        const titleClean = ctx.sanitize.sanitizeText(t.track, 140);
        const artistClean = ctx.sanitize.sanitizeText(t.artist, 120);
        mergeWarningCounts(warnings, titleClean.warnings);
        mergeWarningCounts(warnings, artistClean.warnings);
        if (!titleClean.text || titleClean.suspicious || artistClean.suspicious) continue;
        const id = `music-${sha256Hex(`${artistClean.text}|${titleClean.text}`).slice(0, 12)}`;
        items.push({
          id,
          modality: "audio",
          signalDomain: "music",
          source: "spotify-gdpr",
          projects: [ctx.project],
          title: titleClean.text,
          by: artistClean.text,
          labels: { conviction: "saved" },
          added_at: now,
        });
        reactions.push({
          id: makeReactionId(`${now}|${ctx.project}|${id}|${seq++}`),
          item_id: id,
          project: ctx.project,
          session: ctx.session ?? "ingest-music",
          ts: now,
          verdict: "y",
          tags: ["saved-library"],
        });
      }

      const artistStats = new Map<string, { plays: number; skips: number; fullPlays: number; totalMs: number }>();
      let nocturnalPlays = 0;
      let totalHistoryPlays = 0;

      for (const entry of bundle.streamingHistory ?? []) {
        const rawArtist = entry.master_metadata_album_artist_name ?? entry.artistName ?? "";
        const rawTrack = entry.master_metadata_track_name ?? entry.trackName ?? "";
        const artistClean = ctx.sanitize.sanitizeText(rawArtist, 120);
        const trackClean = ctx.sanitize.sanitizeText(rawTrack, 140);
        mergeWarningCounts(warnings, artistClean.warnings);
        mergeWarningCounts(warnings, trackClean.warnings);
        if (!artistClean.text || artistClean.suspicious || trackClean.suspicious) continue;

        const ms = entry.ms_played ?? entry.msPlayed ?? 0;
        const skipped = entry.skipped === true || ms < 30_000;
        const stats = artistStats.get(artistClean.text) ?? { plays: 0, skips: 0, fullPlays: 0, totalMs: 0 };
        stats.plays++;
        stats.totalMs += Math.max(0, ms);
        if (skipped) stats.skips++;
        else if (ms >= 90_000) stats.fullPlays++;
        artistStats.set(artistClean.text, stats);

        totalHistoryPlays++;
        const tsStr = entry.ts ?? entry.endTime;
        if (tsStr) {
          const parsed = new Date(tsStr);
          if (!Number.isNaN(parsed.getTime())) {
            const hr = parsed.getUTCHours();
            if (hr >= 22 || hr <= 3) nocturnalPlays++;
          }
        }
      }

      for (const [artist, st] of [...artistStats.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const skipRate = st.plays > 0 ? st.skips / st.plays : 0;
        const id = `music-artist-${sha256Hex(artist).slice(0, 12)}`;
        if (st.plays >= 3 && skipRate >= 0.6) {
          bumpCluster(antiClusters, artist, 0.85);
          const ev = makeEvidenceRef({
            modality: "music",
            valence: "anti-taste",
            label: `Skipped artist (${Math.round(skipRate * 100)}% skip rate): ${artist}`,
            weight: 0.85,
            tier: "scoped-lens",
            observedAt: now,
          });
          evidence.push(ev);
          items.push({
            id,
            modality: "audio",
            signalDomain: "music",
            source: "spotify-gdpr",
            projects: [ctx.project],
            title: artist,
            by: artist,
            labels: { conviction: "skipped-anti-taste" },
            added_at: now,
          });
          reactions.push({
            id: makeReactionId(`${now}|${ctx.project}|${id}|${seq++}`),
            item_id: id,
            project: ctx.project,
            session: ctx.session ?? "ingest-music",
            ts: now,
            verdict: "n",
            tags: ["skip-velocity"],
          });
        } else if (st.fullPlays >= 3) {
          bumpCluster(affinityClusters, artist, Math.min(1, st.fullPlays / 10));
          const ev = makeEvidenceRef({
            modality: "music",
            valence: "affinity",
            label: `Completed repeat-play artist (${st.fullPlays} full plays): ${artist}`,
            weight: Math.min(1, 0.45 + st.fullPlays / 15),
            tier: "scoped-lens",
            observedAt: now,
          });
          evidence.push(ev);
        }
      }

      if (totalHistoryPlays >= 6 && nocturnalPlays / totalHistoryPlays >= 0.35) {
        behavioralNotes.push(
          `Nocturnal GDPR streaming pattern (${Math.round((nocturnalPlays / totalHistoryPlays) * 100)}% late-night UTC plays)`,
        );
      }
    }

    return {
      modality: "music",
      formatName: input.kind,
      items,
      reactions,
      signature: {
        topClusters: topEntries(affinityClusters, 10),
        antiClusters: topEntries(antiClusters, 8),
        frontierClusters: topEntries(frontierClusters, 6).map(({ name, weight }) => ({ name, weight })),
        behavioralNotes,
      },
      axisSignals,
      evidence,
      warnings,
    };
  },
};
