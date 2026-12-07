/**
 * The shared page shell and styles for sign-in, the owner's tabs, the team pages and forms. The
 * public profile page has its own, lighter shell (render.ts); the front page (front.ts) has its own
 * shell built on these styles.
 */

import { type RawHtml, html, raw, toString } from "../core/html.js";

export const STYLES = `
:root { color-scheme: light dark; --fg: #111; --bg: #fff; --muted: #4a4a4a; --line: #c8c8c8; --link: #0b4fb3; }
@media (prefers-color-scheme: dark) { :root { --fg: #f2f2f2; --bg: #121212; --muted: #c4c4c4; --line: #555; --link: #9cc3ff; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 1.0625rem/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 32rem; margin: 0 auto; padding: 1.25rem 1rem 3rem; }
h1 { font-size: 1.5rem; line-height: 1.2; }
p { margin: 0 0 1rem; }
.meta { color: var(--muted); font-size: .9375rem; }
label { display: block; font-weight: 700; margin: 0 0 .375rem; }
button { font: inherit; font-weight: 700; min-height: 3rem; padding: .75rem 1.25rem; margin-top: 1rem; border: 2px solid currentColor; border-radius: .5rem; background: var(--bg); color: var(--link); cursor: pointer; }
a { color: var(--link); }
:focus-visible { outline: 3px solid var(--fg); outline-offset: 2px; }
.notice { border-left: 4px solid var(--fg); padding: .5rem 0 .5rem 1rem; margin: 0 0 1rem; }
.notice h2 { font-size: 1.125rem; margin: 0 0 .5rem; }
ul.links { list-style: none; padding: 0; margin: 0 0 .75rem; }
ul.links li { margin: 0 0 .5rem; }
ul.links a { display: block; min-height: 3rem; padding: .625rem 1rem; border: 2px solid currentColor; border-radius: .5rem; font-weight: 700; }
li.post h3 { margin: 0 0 .25rem; font-size: 1.125rem; }
fieldset.choices { border: 1px solid var(--line); border-radius: .5rem; margin: 0 0 1rem; padding: .5rem .75rem .75rem; display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr)); gap: .25rem .5rem; }
fieldset.choices legend { font-weight: 700; }
label.choice { display: flex; align-items: center; gap: .5rem; min-height: 3rem; font-weight: 400; margin: 0; cursor: pointer; }
label.choice input { width: 1.25rem; height: 1.25rem; flex: none; }
label.choice:has(input:checked) { font-weight: 800; text-decoration: underline; }
.avatar-now { display: flex; align-items: center; gap: 1rem; margin: 0 0 .5rem; }
.avatar-now p { margin: 0; }
.avatar-now .photo { width: 5.5rem; height: auto; border-radius: .5rem; flex: none; }
#photo label[for="photo-alt"] { display: block; margin-top: 1rem; }
.install summary { font-weight: 700; cursor: pointer; min-height: 44px; display: flex; align-items: center; }
.install h3 { font-size: 1.0625rem; margin: 1rem 0 .25rem; }
.badges { list-style: none; padding: 0; display: grid; gap: .5rem; }
.badges li { border-left: 4px solid var(--fg); padding-left: .75rem; }
.warn { border-left: 4px solid var(--fg); padding: .25rem 0 .25rem .75rem; }
nav.tabs { border-bottom: 2px solid var(--fg); }
nav.tabs ul { list-style: none; display: flex; flex-wrap: wrap; max-width: 32rem; margin: 0 auto; padding: 0 .5rem; }
nav.tabs li { flex: 1 1 0; min-width: 0; }
nav.tabs a { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 3.25rem; padding: .375rem .25rem; text-decoration: none; font-weight: 600; font-size: .9375rem; color: var(--link); border-bottom: 4px solid transparent; }
nav.tabs a .icon { font-size: 1.25rem; line-height: 1; }
nav.tabs a[aria-current=page] { color: var(--fg); font-weight: 800; border-bottom-color: var(--fg); text-decoration: underline; text-underline-offset: .2em; }
nav.tabs .count { display: inline-block; min-width: 1.4em; margin-left: .2em; padding: 0 .3em; border: 2px solid currentColor; border-radius: 1em; font-size: .8125rem; line-height: 1.3; }
@media (max-width: 430px) { nav.tabs ul { padding: 0 .125rem; } nav.tabs a { font-size: .75rem; padding: .375rem 0; } nav.tabs .count { margin-left: .1em; padding: 0 .2em; font-size: .6875rem; } }
/* In-page jump links (Local help's kinds of help): tappable at 44px, wrapping onto rows on a phone. */
nav.jump ul { list-style: none; padding: 0; margin: 0 0 1.5rem; display: flex; flex-wrap: wrap; gap: .5rem; }
nav.jump a { display: flex; align-items: center; min-height: 2.75rem; padding: .5rem .875rem; border: 2px solid currentColor; border-radius: .5rem; font-weight: 700; }
.skip { position: absolute; left: -9999px; }
.skip:focus { position: static; display: block; padding: .75rem 1rem; }
ul.todo { list-style: none; padding: 0; }
ul.todo li { border: 2px solid var(--fg); border-radius: .5rem; padding: .75rem 1rem; margin: 0 0 .75rem; }
ul.todo a { font-weight: 700; }
dl.stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: .5rem; margin: 0 0 1.5rem; }
dl.stats div { border: 1px solid var(--line); border-radius: .5rem; padding: .5rem; text-align: center; }
dl.stats dt { font-size: .875rem; }
dl.stats dd { margin: 0; font-size: 1.5rem; font-weight: 800; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
fieldset.need { border: 1px solid var(--line); border-radius: .5rem; padding: .75rem 1rem 1rem; margin: 0 0 1rem; }
legend { font-weight: 700; padding: 0 .25rem; }
.field { margin: 0 0 .875rem; }
input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea { width: 100%; font: inherit; padding: .625rem; border: 2px solid var(--fg); border-radius: .5rem; background: var(--bg); color: var(--fg); }
textarea { resize: vertical; }
/* As specific as the input rule above, or that rule wins and the cue never shows. */
input[aria-invalid=true]:not([type=checkbox]):not([type=radio]):not([type=hidden]), select[aria-invalid=true], textarea[aria-invalid=true] { border-width: 4px; border-style: double; }
.msg { margin: .375rem 0 0; }
.msg span { display: block; }
.check { display: flex; gap: .5rem; align-items: center; margin: .5rem 0; min-height: 2.75rem; }
.check input { width: 1.5rem; height: 1.5rem; }
.check label { font-weight: 400; margin: 0; }
details { margin: .5rem 0; }
summary { cursor: pointer; min-height: 2.75rem; display: flex; align-items: center; font-weight: 700; }
.row { display: flex; gap: .5rem; flex-wrap: wrap; }
.row button { margin-top: .25rem; }
button.primary { width: 100%; margin: .5rem 0 1.5rem; }
#team, .box { border: 2px solid var(--fg); border-radius: .5rem; padding: .75rem 1rem; margin: 0 0 1.5rem; }
#team h2, .box h2 { margin-top: 0; }
.member { border-top: 1px solid var(--line); padding-top: .75rem; margin-top: .75rem; }
.quote { border-left: 3px solid var(--line); padding-left: .75rem; white-space: pre-wrap; }
ul.members { padding-left: 1.25rem; }
ul.members li { margin: 0 0 .5rem; }
form.inline { display: inline; }
form.inline button { min-height: 2.75rem; margin: 0 0 0 .5rem; padding: .375rem .75rem; }
ol.posts { list-style: none; padding: 0; margin: 0 0 1.5rem; }
li.post { border-top: 1px solid var(--line); padding: .75rem 0; }
li.post .meta { margin: 0 0 .25rem; }
li.post .body { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0 0 .5rem; }
form.inline-end button { min-height: 2.75rem; margin: 0; padding: .375rem .75rem; }
.notice h3 { font-size: 1.0625rem; margin: 0 0 .5rem; }
.notice ul { margin: 0 0 .5rem; padding-left: 1.25rem; }
.gifts { margin: 0 0 1.5rem; }
form.sealed button { display: block; width: 100%; min-height: 3rem; margin: 0 0 .75rem; padding: 1.5rem 1rem; border: 3px dashed currentColor; border-radius: 1rem; font-size: 1.25rem; font-weight: 700; text-align: center; }
form.sealed .seal { display: block; font-size: 2.5rem; line-height: 1.2; }
form.sealed .for { display: block; font-size: .9375rem; font-weight: 400; margin-top: .25rem; }
.card { border: 3px solid var(--fg); border-radius: 1rem; padding: 1.25rem 1rem; margin: 0 0 1rem; text-align: center; animation: reveal .6s ease-out; }
.card.rare { border-style: double; border-width: 6px; }
.card.legendary { border-style: double; border-width: 8px; }
.card .emoji { font-size: 3.5rem; line-height: 1; display: block; margin-bottom: .5rem; }
.card h3 { font-size: 1.5rem; margin: .25rem 0; }
.card .rarity { font-weight: 700; text-transform: uppercase; letter-spacing: .08em; font-size: .875rem; margin: 0; }
.card .note { white-space: pre-wrap; text-align: left; border-left: 4px solid var(--fg); padding-left: .75rem; }
@keyframes reveal { from { transform: rotateY(90deg) scale(.9); opacity: 0; } to { transform: none; opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .card { animation: none; } }
`.trim();

/** A plain page for forms and messages. Not indexed, never cached. */
/**
 * A page title that says when a form came back with mistakes. Screen readers read the title
 * first, so "Error: Join the support team" tells someone at once that something needs fixing.
 */
export function titled(title: string, hasErrors: boolean): string {
  return hasErrors ? `Error: ${title}` : title;
}

/**
 * The list at the top of a form that came back with mistakes: each one says what to fix and
 * links to its field, so nobody has to hunt down the page. role="alert" reads it out on arrival.
 * `field` is the id of the input the mistake is about.
 */
export function errorList(
  heading: string,
  items: readonly { field: string; message: string }[],
  level: 2 | 3 = 2,
): RawHtml | null {
  if (items.length === 0) return null;
  const h = level === 2 ? html`<h2>${heading}</h2>` : html`<h3>${heading}</h3>`;
  return html`<div class="notice" role="alert" tabindex="-1" id="problems">${h}
<ul>${items.map((i) => html`<li><a href="${`#${i.field}`}">Fix: ${i.message}</a></li>`)}</ul></div>`;
}

/**
 * A page. `nav` (the signed-in tabs) goes above the content, never pinned over it.
 * `app` links the profile's manifest and home-screen icon, which live under /slug/; pages
 * outside a profile (like /start) set it to false, or the browser asks for files that aren't there.
 */
export function page(title: string, body: RawHtml, nav: RawHtml | null = null, app = true): string {
  return toString(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="robots" content="noindex">
${app ? raw('<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="icon-180.png">\n') : null}<meta name="theme-color" content="#0f766e">
<style>${raw(STYLES)}</style>
</head>
<body>${nav === null ? null : html`<a class="skip" href="#content">Skip to content</a>${nav}`}<main id="content">${body}</main></body>
</html>`);
}
