import { contrastRatio, deriveInk, hslToHex, stripHashLower } from "../engine/contrast.ts";
import { estimateTokenCount } from "../graph/markdown.ts";
import type {
  CompiledArtifact,
  DerivedVisualTokens,
  ExportOptions,
  TargetCompiler,
  TasteCardV1,
  TasteGraphV1,
} from "../schema/types.ts";

export interface GeneratedOsTheme {
  readonly base16Yaml: string;
  readonly base24Yaml: string;
  readonly ansiPaletteJson: string;
  readonly themeTokensCss: string;
  readonly designPhysicsJson: string;
  readonly wcagChecks: {
    readonly primaryTextRatio: number;
    readonly mutedTextRatio: number;
    readonly accentOnBgRatio: number;
    readonly chromeBorderRatio: number;
    readonly passesAa: boolean;
  };
}

function defaultTokens(graph: TasteGraphV1): DerivedVisualTokens {
  return (
    graph.taxonomy.visualTokens ?? {
      luminancePole: "void-dark",
      accentHueDeg: 72,
      chromaLevel: 0.72,
      contrastRatioTarget: 4.5,
      surfaceStyle: "hairline-wireframe",
      typographicVoice: "technical-mono",
      motionProfile: "instant-snap",
      densityStepPx: 4,
      borderRadiusPx: 2,
    }
  );
}

export function synthesizeOsTheme(graph: TasteGraphV1, card: TasteCardV1): GeneratedOsTheme {
  const t = defaultTokens(graph);
  const isLight = t.luminancePole === "warm-paper";
  const hue = t.accentHueDeg;
  const sat = Math.round(t.chromaLevel * 100);

  const bg = isLight ? "#FAF6EE" : t.luminancePole === "void-dark" ? "#0F0F0F" : "#14161A";
  const surface = isLight ? "#EFE8D8" : t.luminancePole === "void-dark" ? "#1A1A1A" : "#1D2127";
  const surfaceHi = isLight ? "#E2D7C0" : "#26282E";
  const borderRaw = isLight ? "#8C8270" : "#666666";
  const borderStrong = deriveInk(borderRaw, bg, 3.0);
  const textRaw = isLight ? "#181818" : "#E5E5E5";
  const textPrimary = deriveInk(textRaw, bg, 4.5);
  const textMuted = deriveInk(isLight ? "#524C42" : "#A0A0A0", bg, 4.5);
  const textBright = isLight ? "#0C0C0C" : "#F5F5F5";

  const accentRaw = hslToHex(hue, Math.min(95, sat + 12), isLight ? 38 : 56);
  const accent = deriveInk(accentRaw, bg, 4.5);
  const red = deriveInk(hslToHex(6, 78, isLight ? 42 : 62), bg, 4.5);
  const orange = deriveInk(hslToHex(32, 82, isLight ? 40 : 60), bg, 4.5);
  const yellow = deriveInk(hslToHex(54, 80, isLight ? 36 : 64), bg, 4.5);
  const green = deriveInk(hslToHex(118, 56, isLight ? 36 : 58), bg, 4.5);
  const cyan = deriveInk(hslToHex(184, 62, isLight ? 36 : 58), bg, 4.5);
  const blue = deriveInk(hslToHex(214, 72, isLight ? 42 : 64), bg, 4.5);
  const magenta = deriveInk(hslToHex(286, 58, isLight ? 42 : 68), bg, 4.5);

  const b16: Record<string, string> = {
    base00: stripHashLower(bg),
    base01: stripHashLower(surface),
    base02: stripHashLower(surfaceHi),
    base03: stripHashLower(borderStrong),
    base04: stripHashLower(textMuted),
    base05: stripHashLower(textPrimary),
    base06: stripHashLower(textBright),
    base07: stripHashLower(isLight ? "#000000" : "#FFFFFF"),
    base08: stripHashLower(red),
    base09: stripHashLower(orange),
    base0A: stripHashLower(yellow),
    base0B: stripHashLower(green),
    base0C: stripHashLower(cyan),
    base0D: stripHashLower(accent),
    base0E: stripHashLower(magenta),
    base0F: stripHashLower(blue),
  };

  const b24: Record<string, string> = {
    ...b16,
    base10: stripHashLower(isLight ? "#F2ECE0" : "#080808"),
    base11: stripHashLower(isLight ? "#E8DFCE" : "#040404"),
    base12: stripHashLower(deriveInk(hslToHex(6, 86, isLight ? 36 : 68), bg, 4.5)),
    base13: stripHashLower(deriveInk(hslToHex(54, 88, isLight ? 32 : 70), bg, 4.5)),
    base14: stripHashLower(deriveInk(hslToHex(118, 66, isLight ? 30 : 65), bg, 4.5)),
    base15: stripHashLower(deriveInk(hslToHex(184, 72, isLight ? 30 : 66), bg, 4.5)),
    base16: stripHashLower(deriveInk(hslToHex(hue, Math.min(98, sat + 18), isLight ? 32 : 66), bg, 4.5)),
    base17: stripHashLower(deriveInk(hslToHex(286, 68, isLight ? 36 : 74), bg, 4.5)),
  };

  const schemeName = `taste-engine-${graph.project}`;
  const variant = isLight ? "light" : "dark";

  const base16Yaml = [
    'system: "base16"',
    `name: "${schemeName}"`,
    'author: "taste-engine (deterministic)"',
    `variant: "${variant}"`,
    "palette:",
    ...Object.entries(b16).map(([k, v]) => `  ${k}: "${v}"`),
    "",
  ].join("\n");

  const base24Yaml = [
    'system: "base24"',
    `name: "${schemeName}-24"`,
    'author: "taste-engine (deterministic)"',
    `variant: "${variant}"`,
    "palette:",
    ...Object.entries(b24).map(([k, v]) => `  ${k}: "${v}"`),
    "",
  ].join("\n");

  const ansiPalette = {
    schema: "taste-ansi-palette/1",
    project: graph.project,
    variant,
    background: bg,
    foreground: textPrimary,
    cursor: accent,
    ansi: [
      `#${b16.base00}`,
      `#${b16.base08}`,
      `#${b16.base0B}`,
      `#${b16.base0A}`,
      `#${b16.base0F}`,
      `#${b16.base0E}`,
      `#${b16.base0C}`,
      `#${b16.base05}`,
      `#${b16.base03}`,
      `#${b24.base12}`,
      `#${b24.base14}`,
      `#${b24.base13}`,
      `#${b24.base16}`,
      `#${b24.base17}`,
      `#${b24.base15}`,
      `#${b16.base07}`,
    ],
  };

  const fontMono = "'JetBrains Mono', 'Hack Nerd Font Mono', ui-monospace, monospace";
  const fontSans =
    t.typographicVoice === "literary-serif"
      ? "'Source Serif 4', Georgia, serif"
      : "'Inter', 'Segoe UI', system-ui, sans-serif";
  const durationMs = t.motionProfile === "instant-snap" ? 80 : t.motionProfile === "quiet-stillness" ? 0 : 180;
  const easing =
    t.motionProfile === "instant-snap"
      ? "cubic-bezier(0.2, 0, 0, 1)"
      : t.motionProfile === "quiet-stillness"
        ? "linear"
        : "cubic-bezier(0.22, 1, 0.36, 1)";

  const themeTokensCss = [
    `/* Generated by taste-engine (${graph.snapshotId}) */`,
    ":root {",
    `  --taste-bg: ${bg};`,
    `  --taste-surface: ${surface};`,
    `  --taste-surface-elevated: ${surfaceHi};`,
    `  --taste-border: ${borderStrong};`,
    `  --taste-text: ${textPrimary};`,
    `  --taste-text-muted: ${textMuted};`,
    `  --taste-accent: ${accent};`,
    `  --taste-on-accent: ${deriveInk("#0F0F0F", accent, 4.5)};`,
    `  --taste-radius: ${t.borderRadiusPx}px;`,
    `  --taste-space-unit: ${t.densityStepPx}px;`,
    `  --taste-font-mono: ${fontMono};`,
    `  --taste-font-body: ${fontSans};`,
    `  --taste-motion-ms: ${durationMs}ms;`,
    `  --taste-motion-ease: ${easing};`,
    "}",
    "",
  ].join("\n");

  const primaryTextRatio = +contrastRatio(textPrimary, bg).toFixed(2);
  const mutedTextRatio = +contrastRatio(textMuted, bg).toFixed(2);
  const accentOnBgRatio = +contrastRatio(accent, bg).toFixed(2);
  const chromeBorderRatio = +contrastRatio(borderStrong, bg).toFixed(2);
  const passesAa =
    primaryTextRatio >= 4.5 &&
    mutedTextRatio >= 4.5 &&
    accentOnBgRatio >= 4.5 &&
    chromeBorderRatio >= 3.0;

  const designPhysics = {
    schema: "taste-design-physics/1",
    project: graph.project,
    snapshotId: graph.snapshotId,
    visualTokens: t,
    typography: {
      voice: t.typographicVoice,
      monoStack: fontMono,
      bodyStack: fontSans,
    },
    spacing: {
      unitPx: t.densityStepPx,
      scalePx: [1, 2, 3, 4, 6, 8].map((m) => m * t.densityStepPx),
    },
    radius: {
      maxPx: t.borderRadiusPx,
    },
    motion: {
      profile: t.motionProfile,
      durationMs,
      easing,
    },
    wcagAa: {
      primaryTextRatio,
      mutedTextRatio,
      accentOnBgRatio,
      chromeBorderRatio,
      passesAa,
    },
    ballotProposals: card.proposals,
  };

  return {
    base16Yaml,
    base24Yaml,
    ansiPaletteJson: `${JSON.stringify(ansiPalette, null, 2)}\n`,
    themeTokensCss,
    designPhysicsJson: `${JSON.stringify(designPhysics, null, 2)}\n`,
    wcagChecks: {
      primaryTextRatio,
      mutedTextRatio,
      accentOnBgRatio,
      chromeBorderRatio,
      passesAa,
    },
  };
}

export const osThemeCompiler: TargetCompiler = {
  lens: "os-theme",
  defaultTier: "scoped-lens",
  compile(graph: TasteGraphV1, card: TasteCardV1, _opts: ExportOptions): CompiledArtifact {
    const theme = synthesizeOsTheme(graph, card);
    const files: Record<string, string> = {
      "base16.yaml": theme.base16Yaml,
      "base24.yaml": theme.base24Yaml,
      "ansi-palette.json": theme.ansiPaletteJson,
      "theme-tokens.css": theme.themeTokensCss,
      "design-physics.json": theme.designPhysicsJson,
    };
    const totalText = Object.values(files).join("\n");
    return {
      lens: "os-theme",
      tier: graph.tier,
      files,
      metadata: {
        graphSha256: graph.integrity.canonicalSha256,
        estimatedTokens: estimateTokenCount(totalText),
        worldviewIncluded: Boolean(graph.worldview),
        redactedFieldCount: 0,
      },
    };
  },
};
