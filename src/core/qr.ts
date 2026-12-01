import { encode } from "uqr";

/**
 * QR codes, made here rather than by a third-party service, so a scan never
 * leaks to anyone. Error correction "Q" (~25%) survives a worn or creased card.
 */

/** Quiet zone in modules; the QR spec asks for 4. */
const QUIET = 4;

export function qrMatrix(text: string): boolean[][] {
  return encode(text, { ecc: "Q", border: 0 }).data;
}

/**
 * The matrix as an SVG: one path, each horizontal run of dark modules as a
 * rectangle. Always dark on white, whatever the page theme, so it scans.
 */
export function qrSvg(text: string, title: string): string {
  const m = qrMatrix(text);
  const size = m.length + QUIET * 2;
  let path = "";
  m.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x++;
      path += `M${String(start + QUIET)} ${String(y + QUIET)}h${String(x - start)}v1h-${String(x - start)}z`;
    }
  });
  const safeTitle = title.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(size)} ${String(size)}" shape-rendering="crispEdges" role="img" aria-label="${safeTitle}"><title>${safeTitle}</title><rect width="${String(size)}" height="${String(size)}" fill="#fff"/><path fill="#000" d="${path}"/></svg>`;
}
