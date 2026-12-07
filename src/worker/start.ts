import { isTokenShaped, randomToken, sha256Hex } from "../core/auth.js";
import { type RawHtml, html } from "../core/html.js";
import { LIMITS } from "../core/needs.js";
import { START_LIMITS, type StartField, type StartInput, checkStart } from "../core/start.js";
import { allow, requestLink } from "./auth.js";
import { page, errorList, titled } from "./layout.js";

/**
 * Setting up a new page from a one-time invite (/start?invite=…). Invites are made with
 * `npm run invite`; the site keeps only a hash of each one and nothing about who it's for.
 * Whoever sent the invite never sees or touches the page that comes of it.
 */

export const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const STARTS_PER_IP_PER_HOUR = 10;
const HOUR = 60 * 60 * 1000;

/** True if the invite exists and hasn't expired. Looking doesn't use it up. */
export async function inviteIsValid(db: D1Database, token: unknown, now: number): Promise<boolean> {
  if (!isTokenShaped(token)) return false;
  const row = await db
    .prepare("SELECT 1 AS ok FROM invites WHERE token_hash = ? AND expires_at > ?")
    .bind(await sha256Hex(token), now)
    .first();
  return row !== null;
}

/** Makes an invite and returns its token (for scripts and tests). */
export async function createInvite(db: D1Database, now: number): Promise<string> {
  const token = randomToken();
  await db
    .prepare("INSERT INTO invites (token_hash, created_at, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(token), now, now + INVITE_TTL_MS)
    .run();
  return token;
}

export type StartResult =
  | { kind: "created"; slug: string; profileId: string }
  | { kind: "invalid"; errors: { field: StartField; message: string }[]; values: StartInput }
  | { kind: "expired" }
  | { kind: "limited" };

export function readStartForm(form: FormData): StartInput {
  const s = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  return {
    slug: s("slug"),
    displayName: s("displayName"),
    area: s("area"),
    intro: s("intro"),
    ownerEmail: s("ownerEmail"),
    contactEmail: s("contactEmail"),
  };
}

/**
 * Creates the page and spends the invite in one transaction: the page is only inserted if
 * the invite is still there, and a taken address rolls the whole thing back, so the invite
 * survives for another try.
 */
export async function startPage(opts: {
  db: D1Database;
  token: unknown;
  input: StartInput;
  ip: string;
  now: number;
}): Promise<StartResult> {
  const { db, now } = opts;
  if (!(await allow(db, `start-ip:${await sha256Hex(opts.ip)}`, STARTS_PER_IP_PER_HOUR, HOUR, now)))
    return { kind: "limited" };
  if (!(await inviteIsValid(db, opts.token, now)) || !isTokenShaped(opts.token))
    return { kind: "expired" };
  const checked = checkStart(opts.input);
  if (!checked.ok) return { kind: "invalid", errors: checked.errors, values: opts.input };
  const v = checked.value;
  const taken = {
    kind: "invalid" as const,
    errors: [{ field: "slug" as const, message: "That address is taken. Try another." }],
    values: opts.input,
  };
  if ((await db.prepare("SELECT 1 FROM profiles WHERE slug = ?").bind(v.slug).first()) !== null)
    return taken;

  const hash = await sha256Hex(opts.token);
  const id = `p-${randomToken().slice(0, 16)}`;
  const stamp = new Date(now).toISOString();
  try {
    const [inserted] = await db.batch([
      db
        .prepare(
          "INSERT INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, status, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, 'active', ?, ? WHERE EXISTS (SELECT 1 FROM invites WHERE token_hash = ? AND expires_at > ?)",
        )
        .bind(
          id,
          v.slug,
          v.displayName,
          v.intro,
          v.area,
          v.contactEmail,
          v.ownerEmail,
          stamp,
          stamp,
          hash,
          now,
        ),
      db.prepare("DELETE FROM invites WHERE token_hash = ?").bind(hash),
    ]);
    if ((inserted?.meta.changes ?? 0) === 0) return { kind: "expired" };
  } catch (e) {
    // Someone else took the address between the check and the insert.
    if (String(e).includes("UNIQUE")) return taken;
    throw e;
  }
  return { kind: "created", slug: v.slug, profileId: id };
}

/** After the page exists: email its owner a sign-in link, the same way sign-in always does. */
export async function sendFirstSignIn(opts: {
  db: D1Database;
  profileId: string;
  slug: string;
  ownerEmail: string;
  ip: string;
  pageAddress: string;
  signInUrl: string;
  send: ((email: { to: string; subject: string; text: string }) => Promise<void>) | null;
  now: number;
}): Promise<string | null> {
  const r = await requestLink({
    db: opts.db,
    owner: { id: opts.profileId, slug: opts.slug, ownerEmail: opts.ownerEmail },
    rawEmail: opts.ownerEmail,
    ip: opts.ip,
    pageAddress: opts.pageAddress,
    signInUrl: opts.signInUrl,
    send: opts.send,
    now: opts.now,
  });
  return r.kind === "dev-link" ? r.link : null;
}

export function renderExpiredInvite(): string {
  return page(
    "Invite not found",
    html`<h1>This invite link doesn't work</h1>
<p>It may have expired, or it was already used to set up a page. Invites work once and last 14 days.</p>
<p>Ask the person who sent it for a new one. If you already set up your page, sign in from your page's address.</p>
<p><a href="/privacy">Privacy</a></p>`,
    null,
    false,
  );
}

export function renderCreated(opts: {
  pageAddress: string;
  slug: string;
  devLink: string | null;
}): string {
  return page(
    "Your page is ready",
    html`<h1>Your page is ready</h1>
<p class="notice" role="status">It's at <strong>${opts.pageAddress.replace(/^https?:\/\//, "")}</strong>. We've emailed you a link to sign in. Open it to add what would help you right now.</p>
${opts.devLink === null ? null : html`<p>Local dev: <a href="${opts.devLink}">sign in</a></p>`}
<p>The link works once and expires in 15 minutes. If it expires, ask for a new one at <a href="${`/${opts.slug}/signin`}">your sign-in page</a>.</p>
<p><a href="${`/${opts.slug}`}">See your page</a> · <a href="/privacy">Privacy</a></p>`,
    null,
    false,
  );
}

export function renderStartForm(opts: {
  token: string;
  values?: StartInput;
  errors?: { field: StartField; message: string }[];
  notice?: string | null;
}): string {
  const v = opts.values ?? {
    slug: "",
    displayName: "",
    area: "",
    intro: "",
    ownerEmail: "",
    contactEmail: "",
  };
  const errors = opts.errors ?? [];
  const id = (f: StartField) => `start-${f}`;
  const err = (f: StartField): RawHtml | null => {
    const e = errors.find((x) => x.field === f);
    return e === undefined
      ? null
      : html`<p class="msg" id="${`${id(f)}-msg`}"><span class="error"><strong>Fix: </strong>${e.message}</span></p>`;
  };
  const describe = (f: StartField): RawHtml => {
    const ids = [`${id(f)}-hint`, ...(errors.some((x) => x.field === f) ? [`${id(f)}-msg`] : [])];
    return html` aria-describedby="${ids.join(" ")}"${errors.some((x) => x.field === f) ? html` aria-invalid="true"` : null}`;
  };
  return page(
    titled("Set up your page", errors.length > 0),
    html`<h1>Set up your page</h1>
<p>Someone sent you this invite so you can have your own page on unhoused-help.app: one link that tells people exactly how to help you. It takes a few minutes, and only you can change it.</p>
${opts.notice == null ? null : html`<p class="notice" role="alert">${opts.notice}</p>`}
${errorList(
  "Please fix these to set up your page",
  errors.map((e) => ({ field: id(e.field), message: e.message })),
)}
<form method="post" action="/start">
<input type="hidden" name="invite" value="${opts.token}">
<div class="field"><label for="${id("displayName")}">Your name, as it shows on the page</label>
<p class="meta" id="${`${id("displayName")}-hint`}">A first name is fine. Add a pet if you like: "Sam &amp; Pepper".</p>
<input id="${id("displayName")}" name="displayName" value="${v.displayName}" maxlength="${String(LIMITS.displayName)}" autocomplete="given-name" required${describe("displayName")}>${err("displayName")}</div>
<div class="field"><label for="${id("slug")}">Your page address: unhoused-help.app/…</label>
<p class="meta" id="${`${id("slug")}-hint`}">Letters, numbers and hyphens, like sam or sam-and-pepper. This goes on your QR cards.</p>
<input id="${id("slug")}" name="slug" value="${v.slug}" maxlength="30" autocapitalize="none" autocomplete="off" spellcheck="false" required${describe("slug")}>${err("slug")}</div>
<div class="field"><label for="${id("area")}">Your neighborhood and city</label>
<p class="meta" id="${`${id("area")}-hint`}">Like "Rogers Park, Chicago". Never a street address or a place you stay.</p>
<input id="${id("area")}" name="area" value="${v.area}" maxlength="${String(START_LIMITS.area)}" required${describe("area")}>${err("area")}</div>
<div class="field"><label for="${id("intro")}">A short intro</label>
<p class="meta" id="${`${id("intro")}-hint`}">A sentence or two about you and what would help. Leave out times and places you can be found.</p>
<textarea id="${id("intro")}" name="intro" rows="4" maxlength="${String(LIMITS.intro)}" required${describe("intro")}>${v.intro}</textarea>${err("intro")}</div>
<div class="field"><label for="${id("ownerEmail")}">Email to sign in with</label>
<p class="meta" id="${`${id("ownerEmail")}-hint`}">Private: never shown. Sign-in links come here.</p>
<input id="${id("ownerEmail")}" name="ownerEmail" type="email" value="${v.ownerEmail}" autocomplete="email" required${describe("ownerEmail")}>${err("ownerEmail")}</div>
<div class="field"><label for="${id("contactEmail")}">Email shown on your page</label>
<p class="meta" id="${`${id("contactEmail")}-hint`}">Public: people who want to help write here. It can be the same one, or a different one you're OK sharing.</p>
<input id="${id("contactEmail")}" name="contactEmail" type="email" value="${v.contactEmail}" autocomplete="email" required${describe("contactEmail")}>${err("contactEmail")}</div>
<button type="submit" class="primary">Create my page</button>
</form>
<p><a href="/privacy">What's stored and who can see it</a></p>`,
    null,
    false,
  );
}
