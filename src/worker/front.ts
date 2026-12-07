import { type RawHtml, html, raw, toString } from "../core/html.js";
import { validateSlug } from "../core/slug.js";
import { STYLES } from "./layout.js";

/**
 * The site root and the not-found page. Most people who land here got a card and typed the
 * address without the name, so finding their person comes first. There is no list of pages
 * and no search: typing a name only opens that exact address, the same as typing it in the bar.
 */

export const REPO = "https://github.com/jerry-vrabel-development/unhoused-help";

const FRONT_STYLES = `
.site { display: flex; align-items: center; gap: .625rem; margin: 0 0 1.5rem; font-weight: 800; }
.site img { border-radius: .375rem; }
.find { border: 2px solid var(--fg); border-radius: .75rem; padding: 1rem; margin: 0 0 2rem; }
.find h1 { margin: 0 0 .5rem; }
.find label { margin-top: .75rem; }
.find .msg { margin: 0 0 .75rem; }
.find .msg strong { white-space: nowrap; }
.address { display: flex; align-items: stretch; flex-wrap: wrap; gap: .5rem; }
.address .prefix { align-self: center; font-weight: 700; }
/* min-width: 0 lets the input shrink below its built-in width, so it never pokes past a small screen. */
.address input { flex: 1 1 8rem; min-width: 0; width: auto !important; }
.address button { margin-top: 0; }
h2 { font-size: 1.25rem; margin: 2rem 0 .5rem; }
ol.steps { padding-left: 1.5rem; }
ol.steps li, ul.never li { margin: 0 0 .5rem; }
ul.never { padding-left: 1.25rem; }
footer { border-top: 1px solid var(--line); margin-top: 2.5rem; padding-top: 1rem; }
`;

/** What the "Name from the card" box asks for, and how a bad entry is explained. */
export type FindResult = { kind: "go"; slug: string } | { kind: "bad"; typed: string };

/**
 * Turns what someone typed into an address to open. Accepts the whole link pasted in, or
 * just the name, and forgives a slash, spaces or capitals. Anything else gets explained.
 */
export function findPage(typed: string): FindResult {
  const name = typed
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?unhoused-help\.app\/?/i, "")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\s+/g, "-");
  const slug = validateSlug(name);
  return slug.ok ? { kind: "go", slug: slug.slug } : { kind: "bad", typed };
}

function findBox(typed: string, bad: boolean, heading: RawHtml): RawHtml {
  return html`<section class="find" aria-labelledby="find-h">
${heading}
<p>Their page is <strong>unhoused-help.app/</strong> and then a name. Type the name from the card, or scan the card's QR code with your phone's camera.</p>
<form method="get" action="/">
<label for="find-name">Name from the card</label>
${bad ? html`<p class="msg" id="find-msg"><span>“${typed}” isn't a name a page can have. Names use letters, numbers and hyphens, like <strong>sam</strong> or <strong>sam-and-pepper</strong>.</span></p>` : null}
<div class="address"><span class="prefix" aria-hidden="true">unhoused-help.app/</span><input id="find-name" name="name" value="${typed}" maxlength="80" autocapitalize="none" autocomplete="off" spellcheck="false" required${bad ? html` aria-invalid="true" aria-describedby="find-msg"` : null}><button type="submit">Open their page</button></div>
</form>
</section>`;
}

function shell(title: string, description: string | null, body: RawHtml): string {
  return toString(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${description === null ? html`<meta name="robots" content="noindex">` : html`<meta name="description" content="${description}">`}
<link rel="icon" type="image/png" href="/favicon.ico">
<meta name="theme-color" content="#0f766e">
<style>${raw(STYLES)}${raw(FRONT_STYLES)}</style>
</head>
<body><main>
<p class="site"><img src="/favicon.ico" alt="" width="32" height="32">unhoused-help.app</p>
${body}
<footer><p class="meta"><a href="/privacy">Privacy</a> · <a href="${REPO}">Source code</a> · Free and open source (MIT)</p></footer>
</main></body>
</html>`);
}

/** The home page. `bad` is what someone typed that couldn't be a page's name, if anything. */
export function renderFront(bad: string | null = null): string {
  return shell(
    `${bad === null ? "" : "Error: "}unhoused-help.app: how to help someone who is unhoused`,
    "One link that tells people exactly how to help someone who is unhoused.",
    html`${findBox(bad ?? "", bad !== null, html`<h1 id="find-h">Got a card from someone?</h1>`)}

<h2>What this is</h2>
<p>Each page here belongs to one person who is unhoused. It lists what would actually help them right now, most needed first, with a way to act on each one: email them, say “I've got this”, or give through a link they chose.</p>

<h2>How it works</h2>
<ol class="steps">
<li>A person writes down what would help them right now.</li>
<li>They hand out cards with their page's link and a QR code.</li>
<li>You pick one thing and do it. When it's met, they mark it and say thanks.</li>
</ol>

<h2>What a page never shows</h2>
<ul class="never">
<li>Where someone sleeps, or any place narrower than a neighborhood.</li>
<li>When or where to find them.</li>
<li>A personal phone number. People are contacted by email.</li>
<li>Anything that tracks you: no ads, no analytics, and no cookies unless you sign in.</li>
</ul>
<p><a href="/privacy">What's stored and who can see it</a></p>

<h2>Getting a page</h2>
<p>Pages are set up by invite. Once it's set up, a page belongs to its owner: nobody else can see their sign-in or change what it says.</p>

<h2>Help build it</h2>
<p>This is free, open-source software, built by Jerry Vrabel. You don't have to write code to help.</p>
<ul class="never">
<li><a href="${`${REPO}/issues`}">Tell us what was confusing</a> when you used a page, especially on an older phone or with a screen reader.</li>
<li><a href="${`${REPO}/blob/main/CONTRIBUTING.md`}">Fix or build something</a>: how the code is laid out, how to run it, and how changes get in.</li>
</ul>`,
  );
}

/** Not found: usually a name typed slightly wrong, so offer the box again. */
export function renderNotFound(): string {
  return shell(
    "Page not found",
    null,
    findBox("", false, html`<h1 id="find-h">There's no page at this address</h1>`),
  );
}
