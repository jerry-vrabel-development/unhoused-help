import { helpWithNeedMailto, offerMailto, shareByEmail, shareBySms } from "../core/actions.js";
import { avatarSvg, describeAvatar, initialsOf } from "../core/avatar.js";
import { photoImg } from "./photo.js";
import { formatDate } from "../core/dates.js";
import { type RawHtml, html, raw, toString } from "../core/html.js";
import { type Link, type ProfileView, isPaymentLink, lastUpdated } from "../core/profile.js";

/*
 * Plain, fast, readable on a cheap phone: system fonts, no images required, no
 * scripts. Priority is carried by numbers and order, never by color.
 */
export const STYLES = `
:root { color-scheme: light dark; --fg: #111; --bg: #fff; --muted: #4a4a4a; --line: #c8c8c8; --link: #0b4fb3; }
@media (prefers-color-scheme: dark) { :root { --fg: #f2f2f2; --bg: #121212; --muted: #c4c4c4; --line: #555; --link: #9cc3ff; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 1.0625rem/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 36rem; margin: 0 auto; padding: 1.25rem 1rem 3rem; }
.avatar-wrap { margin: 0 0 .75rem; }
.avatar-wrap svg { display: block; }
.avatar-wrap .photo { display: block; width: 8rem; height: auto; border-radius: .75rem; }
h1 { font-size: 1.75rem; line-height: 1.2; margin: 0 0 .25rem; }
h2 { font-size: 1.125rem; margin: 2rem 0 .75rem; padding-top: 1rem; border-top: 1px solid var(--line); }
p { margin: 0 0 .75rem; }
.area, .meta { color: var(--muted); }
.meta { font-size: .9375rem; }
ol.needs { padding-left: 1.75rem; margin: 0; }
ol.needs li { margin: 0 0 1rem; padding-left: .25rem; }
ol.needs li::marker { font-weight: 700; }
.need-label { font-weight: 700; }
ul.met { list-style: none; padding: 0; margin: 0; }
ul.met li { margin: 0 0 .5rem; }
ul.links { list-style: none; padding: 0; margin: 0; }
ul.links li { margin: 0 0 .75rem; }
ul.links a, a.button { display: block; min-height: 3rem; padding: .75rem 1rem; border: 2px solid currentColor; border-radius: .5rem; color: var(--link); font-weight: 700; text-decoration: underline; }
.need-actions { margin-top: .5rem; display: grid; gap: .5rem; }
.need-actions a.button { min-height: 2.75rem; padding: .5rem .875rem; }
.url { font-weight: 700; overflow-wrap: anywhere; }
a { color: var(--link); }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
a:focus-visible { outline: 3px solid var(--fg); outline-offset: 2px; }
footer { margin-top: 2.5rem; }
`.trim();

function linkList(links: readonly Link[]): RawHtml {
  const items = links.map(
    (l) =>
      html`<li><a href="${l.url}" rel="noopener noreferrer">${l.label}<span aria-hidden="true"> →</span></a></li>`,
  );
  return html`<ul class="links">${items}</ul>`;
}

function section(title: string, id: string, links: readonly Link[]): RawHtml | null {
  if (links.length === 0) return null;
  return html`<section aria-labelledby="${id}"><h2 id="${id}">${title}</h2>${linkList(links)}</section>`;
}

export function renderProfilePage(view: ProfileView, pageUrl: string): string {
  const { profile, needs, links } = view;
  const give = links.filter(isPaymentLink);
  const work = [
    ...(profile.hasResume === true
      ? [{ kind: "resume" as const, label: "My résumé (PDF)", url: `/${profile.slug}/resume.pdf` }]
      : []),
    ...links.filter((l) => l.kind === "resume" || l.kind === "portfolio"),
  ];
  const more = links.filter((l) => l.kind === "other");
  const updated = lastUpdated(view);
  const jobEmail = profile.workEmail ?? profile.contactEmail;
  const emailFor = (kind: string) => (kind === "work" ? jobEmail : profile.contactEmail);

  const open = needs.filter((n) => n.doneOn === null);
  const met = needs.filter((n) => n.doneOn !== null);
  const needItems = open.map(
    (n) =>
      html`<li${n.id === undefined ? null : html` id="${`need-${n.id}`}"`}><span class="need-label">${n.label}</span>${
        n.note === null ? null : html`<br>${n.note}`
      }<br><span class="meta">Updated <time datetime="${n.updatedOn}">${formatDate(n.updatedOn)}</time></span>${
        n.claimed === true
          ? html`<br><span class="meta">Someone on the support team is on it.</span>`
          : null
      }
<div class="need-actions">
<a class="button" href="${helpWithNeedMailto(emailFor(n.kind), n.label)}">I can help with this<span class="visually-hidden">: ${n.label}</span><span aria-hidden="true"> →</span></a>
${n.action === null ? null : html`<a class="button" href="${n.action.url}" rel="noopener noreferrer">${n.action.label}<span aria-hidden="true"> →</span></a>`}
${n.id === undefined ? null : html`<a class="share" href="${`/${profile.slug}/share?need=${n.id}`}">Share with a friend<span class="visually-hidden">: ${n.label}</span></a>`}
</div></li>`,
  );

  const needsSection =
    open.length === 0
      ? html`<p>Nothing listed right now. Check back soon.</p>`
      : html`<ol class="needs">${needItems}</ol>`;

  // Met needs: proof that helping works. Said in words, with a check mark as decoration only.
  const metSection =
    met.length === 0
      ? null
      : html`<section aria-labelledby="met-h">
<h2 id="met-h">Recently met. Thank you!</h2>
<ul class="met">${met.map(
          (n) =>
            html`<li><span aria-hidden="true">✓ </span><span class="need-label">${n.label}</span>: Done, thank you! <span class="meta"><time datetime="${n.doneOn ?? ""}">${formatDate(n.doneOn ?? n.updatedOn)}</time></span></li>`,
        )}</ul>
</section>`;

  const page = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Help ${profile.displayName}</title>
<meta name="description" content="${`What actually helps ${profile.displayName} right now.`}">
<meta name="robots" content="noindex">
<style>${raw(STYLES)}</style>
</head>
<body>
<main>
<header>
${
  profile.photo != null
    ? html`<div class="avatar-wrap">${photoImg({ slug: profile.slug, ...profile.photo })}</div>`
    : profile.avatar === null || profile.avatar === undefined
      ? null
      : html`<div class="avatar-wrap">${avatarSvg(profile.avatar, { size: 96, initials: initialsOf(profile.displayName), label: `${profile.displayName}'s avatar: ${describeAvatar(profile.avatar)}` })}</div>`
}
<h1>${profile.displayName}</h1>
<p class="area">${profile.area}</p>
<p>${profile.intro}</p>
</header>
<section aria-labelledby="needs-h">
<h2 id="needs-h">What helps right now</h2>
<p class="meta">Most needed first.</p>
${needsSection}
</section>
${metSection}
<section aria-labelledby="offer-h">
<h2 id="offer-h">Have something else to offer?</h2>
<p>Please ask first, so nothing goes to waste.</p>
${profile.cantUse === null ? null : html`<p><strong>What I can't take right now:</strong> ${profile.cantUse}</p>`}
<a class="button" href="${offerMailto(profile.contactEmail)}">Ask if I can use something<span aria-hidden="true"> →</span></a>
</section>
${section("Give", "give-h", give)}
${
  work.length === 0 && profile.workEmail === null
    ? null
    : html`<section aria-labelledby="work-h"><h2 id="work-h">Help me find work</h2>${
        profile.workEmail === null
          ? null
          : html`<p>For job offers: <a href="${`mailto:${profile.workEmail}`}">${profile.workEmail}</a></p>`
      }${work.length === 0 ? null : linkList(work)}</section>`
}
${section("More", "more-h", more)}
<section aria-labelledby="join-h">
<h2 id="join-h">Join the support team</h2>
<p>Want to help regularly? The support team is a small group that coordinates, so nothing doubles up.</p>
<ul class="links"><li><a href="${`/${profile.slug}/join`}">Ask to join<span aria-hidden="true"> →</span></a></li></ul>
</section>
<section aria-labelledby="local-h">
<h2 id="local-h">Need help yourself?</h2>
<p>Shelter, food, pets, ID and work help in Rogers Park and across Chicago.</p>
<ul class="links"><li><a href="${`/${profile.slug}/resources`}">See local help<span aria-hidden="true"> →</span></a></li></ul>
</section>
<section aria-labelledby="share-h">
<h2 id="share-h">Share this page</h2>
<p>Know someone who could help with one of these? Send them this page.</p>
<p class="url">${pageUrl.replace(/^https?:\/\//, "")}</p>
<ul class="links">
<li><a href="${shareBySms(profile.displayName, pageUrl)}">Text this page<span aria-hidden="true"> →</span></a></li>
<li><a href="${shareByEmail(profile.displayName, pageUrl)}">Email this page<span aria-hidden="true"> →</span></a></li>
</ul>
</section>
<section aria-labelledby="contact-h">
<h2 id="contact-h">Contact</h2>
<p>${profile.workEmail === null ? null : "For help or offers: "}<a href="${`mailto:${profile.contactEmail}`}">${profile.contactEmail}</a></p>
</section>
<footer class="meta"><p>Page last updated <time datetime="${updated}">${formatDate(updated)}</time>. <a href="/privacy">Privacy</a>: no tracking, no location.</p></footer>
</main>
</body>
</html>`;
  return toString(page);
}
