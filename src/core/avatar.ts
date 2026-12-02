import { type RawHtml, html, raw } from "./html.js";

/**
 * Build-your-own avatars: a shape, a named color and a symbol, drawn as inline SVG
 * (no uploads, nothing that could identify the person or where they are). Every color
 * has a name, so the choice is never made by color alone, and every pair of colors
 * used together meets WCAG contrast (checked in tests).
 */

export const AVATAR_SHAPES = {
  circle: { label: "Circle", svg: '<circle cx="50" cy="50" r="48"/>' },
  square: { label: "Rounded square", svg: '<rect x="3" y="3" width="94" height="94" rx="20"/>' },
  hexagon: { label: "Hexagon", svg: '<polygon points="50,2 92,26 92,74 50,98 8,74 8,26"/>' },
  shield: {
    label: "Shield",
    svg: '<path d="M50 3 L92 17 V47 C92 73 73 90 50 97 C27 90 8 73 8 47 V17 Z"/>',
  },
} as const;

/** Background and foreground for each color. fg on bg is at least 4.5:1 (it carries initials). */
export const AVATAR_COLORS = {
  teal: { label: "Teal", bg: "#0f766e", fg: "#ffffff" },
  blue: { label: "Blue", bg: "#1d4ed8", fg: "#ffffff" },
  purple: { label: "Purple", bg: "#6d28d9", fg: "#ffffff" },
  red: { label: "Red", bg: "#b91c1c", fg: "#ffffff" },
  orange: { label: "Orange", bg: "#c2410c", fg: "#ffffff" },
  green: { label: "Green", bg: "#15803d", fg: "#ffffff" },
  pink: { label: "Pink", bg: "#be185d", fg: "#ffffff" },
  slate: { label: "Slate", bg: "#334155", fg: "#ffffff" },
  gold: { label: "Gold", bg: "#facc15", fg: "#1f2937" },
  sky: { label: "Sky", bg: "#bae6fd", fg: "#0c4a6e" },
} as const;

/**
 * Symbols, drawn in a 100×100 box around the center. "F" parts use the foreground
 * color; "B" parts use the background (eyes, nose, details cut out of a shape).
 */
const F = (s: string) => `<g fill="var(--av-fg)" stroke="var(--av-fg)">${s}</g>`;
const B = (s: string) => `<g fill="var(--av-bg)" stroke="var(--av-bg)">${s}</g>`;
const LINE = (s: string) =>
  `<g fill="none" stroke="var(--av-fg)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${s}</g>`;

export const AVATAR_SYMBOLS = {
  dog: {
    label: "Dog",
    svg:
      F(
        '<ellipse cx="50" cy="55" rx="21" ry="19"/><ellipse cx="29" cy="45" rx="8" ry="16" transform="rotate(20 29 45)"/><ellipse cx="71" cy="45" rx="8" ry="16" transform="rotate(-20 71 45)"/>',
      ) +
      B(
        '<circle cx="42" cy="52" r="3"/><circle cx="58" cy="52" r="3"/><ellipse cx="50" cy="62" rx="5" ry="3.5"/>',
      ),
  },
  paw: {
    label: "Paw print",
    svg: F(
      '<ellipse cx="50" cy="62" rx="15" ry="12"/><ellipse cx="31" cy="44" rx="6" ry="8"/><ellipse cx="43" cy="34" rx="6" ry="8"/><ellipse cx="57" cy="34" rx="6" ry="8"/><ellipse cx="69" cy="44" rx="6" ry="8"/>',
    ),
  },
  cat: {
    label: "Cat",
    svg:
      F(
        '<circle cx="50" cy="56" r="20"/><polygon points="31,46 34,24 46,38"/><polygon points="69,46 66,24 54,38"/>',
      ) +
      B(
        '<circle cx="43" cy="54" r="3"/><circle cx="57" cy="54" r="3"/><polygon points="47,61 53,61 50,64"/>',
      ),
  },
  heart: {
    label: "Heart",
    svg: F(
      '<path d="M50 74 C24 57 26 33 40 31 C45 30 49 33 50 37 C51 33 55 30 60 31 C74 33 76 57 50 74 Z"/>',
    ),
  },
  star: {
    label: "Star",
    svg: F('<polygon points="50,24 57,42 76,42 61,53 67,72 50,61 33,72 39,53 24,42 43,42"/>'),
  },
  sun: {
    label: "Sun",
    svg:
      F('<circle cx="50" cy="50" r="12"/>') +
      LINE(
        '<path d="M50 24 V31 M50 69 V76 M24 50 H31 M69 50 H76 M32 32 L37 37 M63 63 L68 68 M32 68 L37 63 M63 37 L68 32"/>',
      ),
  },
  moon: {
    label: "Moon",
    svg: F('<circle cx="47" cy="50" r="21"/>') + B('<circle cx="58" cy="44" r="17"/>'),
  },
  coffee: {
    label: "Coffee cup",
    svg:
      F('<path d="M30 42 H64 V60 C64 69 57 74 47 74 C37 74 30 69 30 60 Z"/>') +
      LINE(
        '<path d="M64 47 C74 47 74 60 64 60 M40 26 C37 30 43 32 40 36 M50 26 C47 30 53 32 50 36"/>',
      ),
  },
  book: {
    label: "Book",
    svg: F(
      '<path d="M24 32 C33 29 42 30 49 35 V72 C42 67 33 66 24 69 Z M76 32 C67 29 58 30 51 35 V72 C58 67 67 66 76 69 Z"/>',
    ),
  },
  bike: {
    label: "Bicycle",
    svg: LINE(
      '<circle cx="31" cy="60" r="11"/><circle cx="69" cy="60" r="11"/><path d="M31 60 L44 41 L57 60 L44 60 Z M44 41 L62 41 L69 60 M58 33 H66 M42 36 H48"/>',
    ),
  },
  tree: {
    label: "Tree",
    svg: F(
      '<polygon points="50,22 72,58 28,58"/><polygon points="50,34 76,70 24,70"/><rect x="45" y="68" width="10" height="10"/>',
    ),
  },
  house: {
    label: "House",
    svg:
      F('<polygon points="50,24 76,46 70,46 70,74 30,74 30,46 24,46"/>') +
      B('<rect x="44" y="56" width="12" height="18"/>'),
  },
  music: {
    label: "Music note",
    svg: F(
      '<ellipse cx="40" cy="66" rx="9" ry="7"/><ellipse cx="64" cy="60" rx="9" ry="7"/><path d="M45 66 V32 L73 26 V60 H69 V36 L49 40 V66 Z"/>',
    ),
  },
  initials: { label: "Your initials", svg: "" },
} as const;

export type AvatarShape = keyof typeof AVATAR_SHAPES;
export type AvatarColor = keyof typeof AVATAR_COLORS;
export type AvatarSymbol = keyof typeof AVATAR_SYMBOLS;
export interface Avatar {
  shape: AvatarShape;
  color: AvatarColor;
  symbol: AvatarSymbol;
}

export const DEFAULT_AVATAR: Avatar = { shape: "circle", color: "teal", symbol: "initials" };

const has = <T extends object>(o: T, k: unknown): k is keyof T =>
  typeof k === "string" && Object.hasOwn(o, k);

/** "shield|teal|dog" → an Avatar, or null if any part isn't one of the choices. */
export function parseAvatar(stored: unknown): Avatar | null {
  if (typeof stored !== "string") return null;
  const [shape, color, symbol, extra] = stored.split("|");
  if (extra !== undefined) return null;
  if (!has(AVATAR_SHAPES, shape) || !has(AVATAR_COLORS, color) || !has(AVATAR_SYMBOLS, symbol)) {
    return null;
  }
  return { shape, color, symbol };
}

export function formatAvatar(a: Avatar): string {
  return `${a.shape}|${a.color}|${a.symbol}`;
}

/** Up to two initials from a display name: "Jerry & Bash" → "JB", "Sam" → "S". */
export function initialsOf(displayName: string): string {
  const letters = displayName
    .split(/[^\p{L}]+/u)
    .filter((w) => w !== "")
    .map((w) => w[0]?.toUpperCase() ?? "");
  return letters.slice(0, 2).join("");
}

/** "a dog on a teal shield" */
export function describeAvatar(a: Avatar): string {
  const symbol =
    a.symbol === "initials" ? "initials" : AVATAR_SYMBOLS[a.symbol].label.toLowerCase();
  return `${symbol === "initials" ? "initials" : `a ${symbol}`} on a ${AVATAR_COLORS[a.color].label.toLowerCase()} ${AVATAR_SHAPES[a.shape].label.toLowerCase()}`;
}

/**
 * The avatar as inline SVG. With `label`, it's an image with that accessible name;
 * without, it's decorative (aria-hidden), for previews next to a text label.
 */
export function avatarSvg(
  a: Avatar,
  opts: { size: number; initials: string; label?: string },
): RawHtml {
  const c = AVATAR_COLORS[a.color];
  const symbol =
    a.symbol === "initials"
      ? `<text x="50" y="50" dy=".35em" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="700" font-size="${opts.initials.length > 1 ? "36" : "44"}" fill="var(--av-fg)">${escapeXml(opts.initials)}</text>`
      : AVATAR_SYMBOLS[a.symbol].svg;
  const a11y =
    opts.label === undefined
      ? html` aria-hidden="true" focusable="false"`
      : html` role="img" aria-label="${opts.label}"`;
  // Colors go straight into the markup (SVG fill attributes can't use CSS variables).
  const paint = (svg: string) =>
    svg.replaceAll("var(--av-fg)", c.fg).replaceAll("var(--av-bg)", c.bg);
  return html`<svg class="avatar" viewBox="0 0 100 100" width="${String(opts.size)}" height="${String(opts.size)}"${a11y}><g fill="${c.bg}">${raw(AVATAR_SHAPES[a.shape].svg)}</g>${raw(paint(symbol))}</svg>`;
}

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${String(ch.charCodeAt(0))};`);
}

/** WCAG relative luminance contrast between two #rrggbb colors. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
