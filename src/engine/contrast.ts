export function normalizeHex(hex: string): string {
  const raw = String(hex ?? "").trim();
  const match = raw.match(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!match) throw new Error(`Invalid hex color: ${hex}`);
  const h = match[1]!;
  const six = h.length === 3 ? `${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : h;
  return `#${six.toUpperCase()}`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHex(hex);
  return [
    parseInt(norm.slice(1, 3), 16),
    parseInt(norm.slice(3, 5), 16),
    parseInt(norm.slice(5, 7), 16),
  ];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0").toUpperCase())
      .join("")
  );
}

export function hslToHex(hDeg: number, sPct: number, lPct: number): string {
  const h = ((hDeg % 360) + 360) % 360;
  const s = Math.max(0, Math.min(100, sPct)) / 100;
  const l = Math.max(0, Math.min(100, lPct)) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return rgbToHex((r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255);
}

/** WCAG 2.x relative luminance in [0, 1]. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio in [1, 21]. */
export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Walks an accent or foreground color toward black (for light bg) or white (for dark bg)
 * until WCAG 2.x contrastRatio >= minRatio.
 */
export function deriveInk(fgHex: string, bgHex: string, minRatio = 4.5): string {
  const normFg = normalizeHex(fgHex);
  const normBg = normalizeHex(bgHex);
  if (contrastRatio(normFg, normBg) >= minRatio) return normFg;

  const [r, g, b] = hexToRgb(normFg);
  const bgLum = relativeLuminance(normBg);
  const target = bgLum > 0.35 ? 0 : 255;
  const steps = 1024;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const candidate = rgbToHex(r + (target - r) * t, g + (target - g) * t, b + (target - b) * t);
    if (contrastRatio(candidate, normBg) >= minRatio) return candidate;
  }
  return target === 0 ? "#000000" : "#FFFFFF";
}

export function stripHashLower(hex: string): string {
  return normalizeHex(hex).slice(1).toLowerCase();
}
