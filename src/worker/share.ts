import { helpWithNeedMailto } from "../core/actions.js";
import { formatDate } from "../core/dates.js";
import { html, raw, toString } from "../core/html.js";
import type { Need, ProfileView } from "../core/profile.js";
import { qrSvg } from "../core/qr.js";
import { shareMailto, shareMessage, smsHref } from "../core/share.js";
import { STYLES } from "./render.js";

/**
 * One need on its own page (/:slug/share?need=…), made to be passed along: text it, email
 * it, copy the link, or show the QR code to someone standing next to you. Link previews in
 * messages show the need, through Open Graph tags.
 */
export function renderSharePage(
  view: ProfileView,
  need: Need,
  shareUrl: string,
  pageUrl: string,
): string {
  const { profile } = view;
  const name = profile.displayName;
  const message = shareMessage(name, need.label, shareUrl);
  const met = need.doneOn !== null;
  const title = met ? `${name}: ${need.label} (met, thank you!)` : `Help ${name}: ${need.label}`;
  const description = met
    ? `This need was met. See what helps ${name} right now.`
    : (need.note ?? `See how you can help ${name}.`);
  const back = need.id === undefined ? pageUrl : `${pageUrl}#need-${need.id}`;

  return toString(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="robots" content="noindex">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${shareUrl}">
<style>${raw(STYLES)}
.share-box input { width: 100%; font: inherit; padding: .5rem; border: 2px solid currentColor; border-radius: .5rem; background: transparent; color: inherit; }
.qr svg { width: 12rem; height: auto; background: #fff; padding: .5rem; border-radius: .5rem; }
</style>
</head>
<body>
<main>
<header>
<p class="meta"><a href="${pageUrl}">${name}</a> · ${profile.area}</p>
<h1>${met ? html`Met, thank you: ${need.label}` : html`${name} needs: ${need.label}`}</h1>
${need.note === null ? null : html`<p>${need.note}</p>`}
<p class="meta">${
    met
      ? html`Met <time datetime="${need.doneOn ?? ""}">${formatDate(need.doneOn ?? need.updatedOn)}</time>.`
      : html`Updated <time datetime="${need.updatedOn}">${formatDate(need.updatedOn)}</time>.`
  }${need.claimed === true && !met ? html` Someone on the support team is on it.` : null}</p>
</header>
${
  met
    ? html`<p><a class="button" href="${pageUrl}">See what helps ${name} right now<span aria-hidden="true"> →</span></a></p>`
    : html`<div class="need-actions">
<a class="button" href="${helpWithNeedMailto(profile.contactEmail, need.label)}">I can help with this<span aria-hidden="true"> →</span></a>
<a class="button" href="${back}">See ${name}&#39;s whole page<span aria-hidden="true"> →</span></a>
</div>
<section aria-labelledby="share-h" class="share-box">
<h2 id="share-h">Pass it on</h2>
<p>Know someone who could help? Send them this need.</p>
<div class="need-actions">
<a class="button" href="${smsHref(message)}">Text it to a friend<span aria-hidden="true"> →</span></a>
<a class="button" href="${shareMailto(name, need.label, message)}">Email it to a friend<span aria-hidden="true"> →</span></a>
</div>
<p><label for="share-link">Or copy the link (press and hold to copy):</label></p>
<input id="share-link" type="url" value="${shareUrl}" readonly>
<h3>Show this to someone next to you</h3>
<div class="qr">${raw(qrSvg(shareUrl, `QR code for this need: ${need.label}`))}</div>
</section>`
}
<footer class="meta"><p><a href="/privacy">Privacy</a>: no tracking, no location.</p></footer>
</main>
</body>
</html>`);
}
