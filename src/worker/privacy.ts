import { html, toString } from "../core/html.js";

/**
 * The site-wide privacy page, at /privacy. Plain language, and only what's true of the
 * code today: every retention period here is enforced in code (see cleanup.ts and
 * the tests that pin it). Change this page whenever that changes.
 */
export function renderPrivacyPage(): string {
  return toString(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy · unhoused-help.app</title>
<meta name="description" content="What unhoused-help.app stores, who can see it, and how long it's kept.">
<style>body{margin:0;font:1.0625rem/1.55 system-ui,sans-serif;color:#111;background:#fff}main{max-width:40rem;margin:0 auto;padding:1.25rem 1rem 3rem}h1{font-size:1.6rem}h2{font-size:1.2rem;margin-top:2rem}a{color:#0b4f8a}li{margin:.25rem 0}@media (prefers-color-scheme:dark){body{color:#f2f2f2;background:#111}a{color:#8cc4ff}}</style>
</head>
<body><main>
<h1>Privacy</h1>
<p>unhoused-help.app gives people who are unhoused one page that tells others how to help. Here is what it stores, who can see it, and how long it's kept, in plain words.</p>

<h2>If you just visit a page</h2>
<ul>
<li>We store nothing about you. There's no tracking, no ads and no analytics, and visitors get no cookies.</li>
<li>Pages show a neighborhood, not an exact location. The site warns page owners before they save an address, a time of day or a routine, anything that could say where or when to find them.</li>
</ul>

<h2>If you join someone's support team</h2>
<ul>
<li>We store your name, your email, what you said about how you'd like to help, and what you post.</li>
<li>Your email is seen only by the person whose page it is. Other team members see your name, never your email.</li>
<li>The public page may say someone is helping with a need. It never says who.</li>
<li>Badges for helping are just between you and the page owner. Other team members don't see yours, and the public page never shows them.</li>
<li>Emails come only when you ask to sign in, when you're welcomed to the team, and when the page owner posts an update. Every update email has a link to stop them.</li>
<li><strong>Leave the team at any time</strong> from the team page. Your name, email and private messages are deleted right away. Messages you posted to the whole team stay, shown as "Former member".</li>
<li>If the page owner never answers your request to join, it's deleted after 30 days.</li>
</ul>

<h2>If someone emails you a thank-you card</h2>
<ul>
<li>Your email address is used to send it once and isn't stored. The card is kept at a private link with your name and any note they wrote, until the page owner deletes it or the page is deleted.</li>
</ul>

<h2>If you have a page</h2>
<ul>
<li>We store what you put on it: your name, intro, neighborhood, contact email, needs, links, your avatar or photo, and a résumé if you add one. Your sign-in email is never shown.</li>
<li>Photos have their location and camera data removed before they're saved. What's visible in the picture stays, so check the background.</li>
<li><strong>Download a copy</strong> of everything on your page and team at any time, from Home, under "Your data".</li>
<li><strong>Delete your page</strong> from the same place. Your needs, team, messages, cards, photo and résumé are deleted right away, and everyone is signed out.</li>
</ul>

<h2>How long things are kept</h2>
<ul>
<li>Sign-in links and codes: deleted when used, and they expire after 15 minutes. Only a scrambled form of each is stored.</li>
<li>Staying signed in: up to 30 days, unless you sign out. "Sign out on all devices" ends every session at once.</li>
<li>Limits that stop someone from flooding the site keep a scrambled form of the internet address or email for up to 2 days.</li>
<li>Team posts and private messages: kept as long as the page exists, so the team keeps its history. Anyone can delete what they posted, and the page owner can delete any team post. When the page is deleted, every message goes with it.</li>
<li>Deleted data can stay in the database's automatic recovery history for up to 30 days. After that it's gone.</li>
</ul>

<h2>Who else can see stored data</h2>
<ul>
<li>The site runs on Cloudflare, which stores the data encrypted and sends the emails.</li>
<li>Whoever runs the site can technically read what's stored, the way the owner of any website could. The site is built so they never need to, and nobody else gets access.</li>
<li>Nothing is sold or shared with anyone, ever.</li>
</ul>

<p><a href="/">unhoused-help.app home</a></p>
</main></body>
</html>`);
}
