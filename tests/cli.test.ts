import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLI_VERSION, runCli } from "../src/cli.ts";
import * as rootExport from "../src/index.ts";
import * as lensesExport from "../src/lenses/index.ts";
import * as rorschachExport from "../src/rorschach/index.ts";
import * as schemaExport from "../src/schema/types.ts";

describe("taste CLI contract, offline demo, and ESM subpath exports", () => {
  test("verifies all four ESM subpath exports resolve cleanly", () => {
    expect(typeof rootExport.runOfflineDemo).toBe("function");
    expect(schemaExport.ALL_SIGNAL_MODALITIES.length).toBe(7);
    expect(typeof rorschachExport.replayRorschachTrials).toBe("function");
    expect(typeof lensesExport.exportLensArtifact).toBe("function");
  });

  test("honors strict 0/1/2 exit codes and runs offline demo under 2 seconds", async () => {
    expect(await runCli(["--help"])).toBe(0);
    expect(await runCli(["--version"])).toBe(0);
    const verProc = Bun.spawnSync(["bun", "src/cli.ts", "--version"], {
      cwd: join(import.meta.dir, ".."),
      stdout: "pipe",
    });
    expect(verProc.exitCode).toBe(0);
    expect(verProc.stdout.toString("utf8").trim()).toBe(CLI_VERSION);
    expect(CLI_VERSION).toBe("1.0.0");
    expect(await runCli(["unknown-command"])).toBe(2);
    expect(await runCli(["--unknown-flag"])).toBe(2);

    const t0 = performance.now();
    expect(await runCli(["demo", "--json"])).toBe(0);
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  test("executes full local CLI lifecycle (init -> ingest -> compile -> export -> query -> worldview -> diff)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "taste-cli-flow-"));
    const outDir = join(dir, "out");
    try {
      const bmFile = join(dir, "bookmarks.md");
      writeFileSync(bmFile, "- [Swiss Grid Essay](https://design.example.org/swiss)\n", "utf8");

      const wvFile = join(dir, "worldview.yaml");
      writeFileSync(
        wvFile,
        `schemaVersion: 1\nsensitivity: private-full\nratifiedByUser: true\nratifiedAt: "2026-04-01T00:00:00Z"\nepistemicPostures:\n  - posture: "Empirical craft"\ntraditionsAndAnchors: []\nethicalCommitments: []\nrhetoricalRedLines: []\nproductiveTensions: []\n`,
        "utf8",
      );

      expect(await runCli(["init", "--dir", dir, "--project", "work", "--json"])).toBe(0);
      expect(await runCli(["ingest", "--dir", dir, "--project", "work", "--modality", "bookmarks", "--file", bmFile, "--json"])).toBe(0);
      expect(await runCli(["worldview", "--dir", dir, "--file", wvFile, "--json"])).toBe(0);
      expect(await runCli(["compile", "--dir", dir, "--project", "work", "--json"])).toBe(0);
      expect(await runCli(["compile", "--dir", dir, "--project", "work", "--json"])).toBe(0);
      expect(await runCli(["diff", "--dir", dir, "--project", "work", "1", "2", "--json"])).toBe(0);
      expect(await runCli(["export", "--dir", dir, "--project", "work", "--lens", "os-theme", "--out", outDir, "--json"])).toBe(0);
      expect(await runCli(["query", "--dir", dir, "--project", "work", "--text", "swiss grid", "--json"])).toBe(0);
      // Missing snapshot project fails cleanly with exit 1.
      expect(await runCli(["export", "--dir", dir, "--project", "missing", "--lens", "public-card", "--json"])).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
