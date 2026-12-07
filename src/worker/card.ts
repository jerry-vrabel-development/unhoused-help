import { type RawHtml, html, raw, toString } from "../core/html.js";
import type { ProfileView } from "../core/profile.js";
import { qrSvg } from "../core/qr.js";

/*
 * A letter-size sheet of 8 identical business cards (3.5in × 2in), 2 across and 4 down, with
 * dashed cut lines: one printed page gives 8 cards to hand out.
 *
 * Every size on a card is a multiple of --u. When printing, --u is exactly 1 inch, so the cards
 * come out true to size at 100% scale. On a screen, --u shrinks to fit, and only one card shows
 * (a preview): the other 7 are copies, and a sheet of 8 can't fit a phone.
 */
const STYLES = `
* { box-sizing: border-box; }
:root { --u: min(1in, calc((100vw - 2rem) / 3.5)); }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #000; background: #fff; }
.instructions { max-width: 36rem; margin: 0 auto; padding: 1rem; font-size: 1.0625rem; line-height: 1.5; }
.instructions a { color: #0b4fb3; }
.sheet { display: grid; grid-template-columns: calc(3.5 * var(--u)); grid-auto-rows: calc(2 * var(--u)); justify-content: center; margin: 0 auto 2rem; }
.sheet .card:not(:first-child) { display: none; }
.card { width: calc(3.5 * var(--u)); height: calc(2 * var(--u)); padding: calc(.18 * var(--u)); border: 1px dashed #777; display: grid; grid-template-columns: calc(1.3 * var(--u)) 1fr; gap: calc(.14 * var(--u)); align-items: center; overflow: hidden; }
.card svg { width: calc(1.3 * var(--u)); height: calc(1.3 * var(--u)); display: block; }
/* Type in points, as multiples of --u: 13pt is 13/72 of an inch. */
.card .title { font-size: calc(13 / 72 * var(--u)); font-weight: 700; line-height: 1.15; margin: 0 0 calc(.04 * var(--u)); overflow-wrap: anywhere; }
.card .area { font-size: calc(8.5 / 72 * var(--u)); margin: 0 0 calc(.08 * var(--u)); }
.card .url { font-size: calc(9 / 72 * var(--u)); font-weight: 700; margin: 0 0 calc(.06 * var(--u)); }
.card .url .host { white-space: nowrap; }
.card .scan { font-size: calc(8.5 / 72 * var(--u)); margin: 0; }
@page { size: letter; margin: .5in; }
@media print {
  :root { --u: 1in; }
  .instructions { display: none; }
  .sheet { grid-template-columns: repeat(2, calc(3.5 * var(--u))); margin: 0; }
  .sheet .card:not(:first-child) { display: grid; }
}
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
<p>Here's how each card looks. Print this page on letter paper at <strong>100% scale</strong> (not "fit to page") to get a sheet of 8, then cut along the dashed lines.</p>
<p>Before handing them out, scan one with your phone to check it opens <strong>${shortUrl}</strong>.</p>
<p><a href="${`/${profile.slug}`}">Back to the page</a></p>
</div>
<div class="sheet" aria-label="How each card looks">${cards}</div>
</main>
</body>
</html>`);
}
