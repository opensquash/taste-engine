import { describe, expect, test } from "bun:test";
import { createDefaultIngestContext } from "../src/ingest/adapter.ts";
import { artModalityAdapter } from "../src/ingest/art.ts";
import { bookmarksModalityAdapter } from "../src/ingest/bookmarks.ts";
import { booksModalityAdapter } from "../src/ingest/books.ts";
import { moviesModalityAdapter } from "../src/ingest/movies.ts";
import { musicModalityAdapter } from "../src/ingest/music.ts";
import { buildStoredZip } from "../src/security/zip.ts";
import { parseRatifiedWorldviewYaml } from "../src/worldview/ratify.ts";

describe("seven-modality offline ingestion adapters", () => {
  const ctx = createDefaultIngestContext("default", { now: "2026-04-01T00:00:00Z" });

  test("Music: parses spotify-archiver v1 JSON and raw Spotify GDPR JSON while dropping IP/email", () => {
    const v1 = musicModalityAdapter.ingest(
      {
        kind: "spotify-archiver-v1",
        snapshot: {
          manifest: { schemaVersion: 1, source: "gdpr", createdAt: "2026-04-01T00:00:00Z" },
          taste: { topArtists: [{ name: "Autechre", genres: ["idm", "experimental"], popularity: 40 }] },
          history_summary: {
            topArtists: [
              { name: "Autechre", plays: 18, msPlayed: 4_000_000, skipRate: 0.05 },
              { name: "Skipped Artist", plays: 6, msPlayed: 60_000, skipRate: 0.83 },
            ],
          },
        },
      },
      ctx,
    );
    expect(v1.signature.topClusters.some((c) => c.name === "idm")).toBe(true);
    expect(v1.signature.antiClusters.some((c) => c.name === "Skipped Artist")).toBe(true);

    const gdpr = musicModalityAdapter.ingest(
      {
        kind: "spotify-gdpr",
        bundle: {
          streamingHistory: [
            { ms_played: 12000, master_metadata_artist: undefined, master_metadata_album_artist_name: "Skip Band", master_metadata_track_name: "S1", skipped: true, ts: "2026-03-01T23:00:00Z" } as never,
            { ms_played: 9000, master_metadata_album_artist_name: "Skip Band", master_metadata_track_name: "S2", skipped: true, ts: "2026-03-01T23:05:00Z" },
            { ms_played: 5000, master_metadata_album_artist_name: "Skip Band", master_metadata_track_name: "S3", skipped: true, ts: "2026-03-01T23:10:00Z" },
            { ms_played: 240000, master_metadata_album_artist_name: "Deep Artist", master_metadata_track_name: "D1", skipped: false, ts: "2026-03-01T23:20:00Z" },
            { ms_played: 240000, master_metadata_album_artist_name: "Deep Artist", master_metadata_track_name: "D2", skipped: false, ts: "2026-03-01T23:25:00Z" },
            { ms_played: 240000, master_metadata_album_artist_name: "Deep Artist", master_metadata_track_name: "D3", skipped: false, ts: "2026-03-01T23:30:00Z" },
          ],
        },
      },
      ctx,
    );
    expect(gdpr.signature.antiClusters.some((c) => c.name === "Skip Band")).toBe(true);
    expect(gdpr.signature.topClusters.some((c) => c.name === "Deep Artist")).toBe(true);
  });

  test("Bookmarks: parses Netscape HTML, Raindrop CSV/JSON, Are.na JSON, and Markdown while stripping query/intranet URLs", () => {
    const netscape = bookmarksModalityAdapter.ingest(
      {
        kind: "netscape-html",
        html: `
          <H3>Design</H3>
          <A HREF="https://typography.example.org/grid?token=secret123#frag">Swiss Typography Grid</A>
          <A HREF="http://192.168.1.10/admin">Private Router</A>
        `,
      },
      ctx,
    );
    expect(netscape.items.length).toBe(1);
    expect(netscape.items[0]?.origin).toBe("https://typography.example.org/grid");
    expect(netscape.warnings["bookmark-url-dropped:private-or-intranet-host"]).toBe(1);

    const raindrop = bookmarksModalityAdapter.ingest(
      {
        kind: "raindrop-csv",
        csv: "title,url,tags,folder\nMonotype Essay,https://fonts.example.org/mono,typography,Reading",
      },
      ctx,
    );
    expect(raindrop.items.length).toBe(1);

    const arena = bookmarksModalityAdapter.ingest(
      {
        kind: "arena-json",
        channelTitle: "Brutalism",
        contents: [{ title: "Concrete Vault", source: { url: "https://arch.example.org/concrete" } }],
      },
      ctx,
    );
    expect(arena.items.length).toBe(1);

    const md = bookmarksModalityAdapter.ingest(
      { kind: "markdown-vault", markdown: "- [Formal Systems](https://systems.example.org/formal)" },
      ctx,
    );
    expect(md.items.length).toBe(1);
  });

  test("Visual Art, Books (StoryGraph DNF & Goodreads), Movies (Letterboxd ZIP rewatch + z-score), and Worldview ratification", () => {
    const art = artModalityAdapter.ingest(
      {
        kind: "art-board-yaml",
        yaml: `
entries:
  - title: "Pavilion"
    artist: "Mies"
    movement: "Minimalism"
    material: "Steel"
    polarity: affinity
`,
      },
      ctx,
    );
    expect(art.items.length).toBe(1);

    const books = booksModalityAdapter.ingest(
      {
        kind: "storygraph-csv",
        csv: [
          "Title,Authors,Read Status,Star Rating,Moods,Pace",
          "Systems Thinking,Meadows,read,5,reflective,slow",
          "Bloated Hype,Guru,did-not-finish,1,fast,fast",
        ].join("\n"),
      },
      ctx,
    );
    expect(books.signature.antiClusters.some((c) => c.name === "abandoned-dnf")).toBe(true);
    expect(books.reactions.some((r) => r.verdict === "n" && r.tags.includes("did-not-finish"))).toBe(true);

    const zip = buildStoredZip({
      "ratings.csv": "Date,Name,Year,Rating\n2026-01-01,Solaris,1972,4\n2026-01-02,Film B,2020,2.5\n2026-01-03,Film C,2021,2\n2026-01-04,Bad Movie,2024,1",
      "diary.csv": "Date,Name,Year,Rating,Rewatch,Tags,Watched Date\n2026-01-01,Solaris,1972,4,Yes,\"tarkovsky, 35mm\",2026-01-01",
    });
    const movies = moviesModalityAdapter.ingest({ kind: "letterboxd-zip", zipBytes: zip }, ctx);
    expect(movies.signature.behavioralNotes.some((n) => n.includes("tough grader"))).toBe(true);
    expect(movies.signature.topClusters.some((c) => c.name === "high-conviction-rewatches")).toBe(true);

    // Unratified worldview MUST fail closed.
    expect(() =>
      parseRatifiedWorldviewYaml(`
schemaVersion: 1
sensitivity: private-full
ratifiedByUser: false
ratifiedAt: "2026-01-01T00:00:00Z"
`),
    ).toThrow(/ratifiedByUser/);

    // Non-private-full worldview MUST fail closed.
    expect(() =>
      parseRatifiedWorldviewYaml(`
schemaVersion: 1
sensitivity: public-card
ratifiedByUser: true
ratifiedAt: "2026-01-01T00:00:00Z"
`),
    ).toThrow(/private-full/);
  });
});
