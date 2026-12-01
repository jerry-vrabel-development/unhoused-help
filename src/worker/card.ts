import { type RawHtml, html, raw, toString } from "../core/html.js";
import type { ProfileView } from "../core/profile.js";
import { qrSvg } from "../core/qr.js";

/*
 * A letter-size sheet of 8 business cards (3.5in × 2in), 2 across and 4 down,
 * with dashed cut lines. Sizes are in inches and points so the print is true
 * to size at 100% scale.
 */
const STYLES = `
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #000; background: #fff; }
.instructions { max-width: 36rem; margin: 0 auto; padding: 1rem; font-size: 1.0625rem; line-height: 1.5; }
.instructions a { color: #0b4fb3; }
.sheet { display: grid; grid-template-columns: repeat(2, 3.5in); grid-auto-rows: 2in; justify-content: center; margin: 0 auto 2rem; }
.card { width: 3.5in; height: 2in; padding: .18in; border: 1px dashed #777; display: grid; grid-template-columns: 1.3in 1fr; gap: .14in; align-items: center; overflow: hidden; }
.card svg { width: 1.3in; height: 1.3in; display: block; }
.card .title { font-size: 13pt; font-weight: 700; line-height: 1.15; margin: 0 0 .04in; overflow-wrap: anywhere; }
.card .area { font-size: 8.5pt; margin: 0 0 .08in; }
.card .url { font-size: 9pt; font-weight: 700; margin: 0 0 .06in; }
.card .url .host { white-space: nowrap; }
.card .scan { font-size: 8.5pt; margin: 0; }
@page { size: letter; margin: .5in; }
@media print { .instructions { display: none; } .sheet { margin: 0; } }
`.trim();

export function renderCardSheet(view: ProfileView, pageUrl: string): string {
  const { profile } = view;
  const shortUrl = pageUrl.replace(/^https?:\/\//, "");
  const qr = raw(qrSvg(pageUrl, `QR code for ${shortUrl}`));
  // Keep the domain on one line (a break at its hyphen invites typos); allow a break only after "/".
  const slash = shortUrl.indexOf("/");
  const urlText = html`<span class="host">${shortUrl.slice(0, slash)}</span>/<wbr>${shortUrl.slice(slash + 1)}`;
  const card: RawHtml = html`<div class="card">${qr}<div><p class="title">Help ${profile.displayName}</p><p class="area">${profile.area}</p><p class="url">${urlText}</p><p class="scan">Scan to see what helps right now.</p></div></div>`;
  const cards = Array.from({ length: 8 }, () => card);

  return toString(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cards for ${shortUrl}</title>
<meta name="robots" content="noindex">
<style>${raw(STYLES)}</style>
</head>
<body>
<main>
<div class="instructions">
<h1>Printable cards</h1>
<p>Print this page on letter paper at <strong>100% scale</strong> (not "fit to page"), then cut along the dashed lines. You get 8 cards per sheet.</p>
<p>Before handing them out, scan one with your phone to check it opens <strong>${shortUrl}</strong>.</p>
<p><a href="${`/${profile.slug}`}">Back to the page</a></p>
</div>
<div class="sheet" aria-label="8 identical cards">${cards}</div>
</main>
</body>
</html>`);
}
