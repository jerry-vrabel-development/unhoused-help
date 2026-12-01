import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { qrMatrix, qrSvg } from "../src/core/qr.js";

/** Rasterize a module grid (with quiet zone) to RGBA pixels and decode it like a phone camera would. */
function decode(grid: boolean[][]): string | null {
  const scale = 6;
  const n = grid.length;
  const px = n * scale;
  const data = new Uint8ClampedArray(px * px * 4).fill(255);
  grid.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const i = ((y * scale + dy) * px + (x * scale + dx)) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    });
  });
  return jsQR(data, px, px)?.data ?? null;
}

/** Rebuild the module grid from the SVG's path, so the test checks what we actually serve. */
function gridFromSvg(svg: string): boolean[][] {
  const size = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)?.[1]);
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const d = /<path fill="#000" d="([^"]*)"/.exec(svg)?.[1] ?? "";
  for (const m of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const [x, y, w] = [Number(m[1]), Number(m[2]), Number(m[3])];
    for (let i = 0; i < w; i++) {
      const row = grid[y];
      if (row) row[x + i] = true;
    }
  }
  return grid;
}

describe("QR codes", () => {
  it.each([
    "https://unhoused-help.app/jerry",
    "https://unhoused-help.app/a-longer-name-30-chars-xxxxxx",
  ])("the served SVG decodes back to %s", (url) => {
    const svg = qrSvg(url, "QR code");
    expect(decode(gridFromSvg(svg))).toBe(url);
  });

  it("has a 4-module white quiet zone and dark-on-white colors", () => {
    const svg = qrSvg("https://unhoused-help.app/jerry", "QR code");
    const size = qrMatrix("https://unhoused-help.app/jerry").length;
    expect(svg).toContain(`viewBox="0 0 ${String(size + 8)} ${String(size + 8)}"`);
    expect(svg).toContain('fill="#fff"');
    expect(svg).toContain('<path fill="#000"');
    const grid = gridFromSvg(svg);
    for (const i of [0, 1, 2, 3, size + 4, size + 7]) {
      expect(grid[i]?.some(Boolean)).toBe(false);
    }
  });

  it("labels the image for screen readers and escapes the label", () => {
    const svg = qrSvg("https://unhoused-help.app/jerry", 'QR "code" <for> Jerry & Bash');
    expect(svg).toContain(
      'role="img" aria-label="QR &#34;code&#34; &#60;for&#62; Jerry &#38; Bash"',
    );
    expect(svg).not.toContain("<for>");
  });
});
