/**
 * Thank-you cards the owner sends by email from the Needs tab, and the card page (/t/<id>) they link
 * to. The helper's email is used once to send the card and is never stored.
 */

import { errorList } from "./layout.js";
import { randomToken, sha256Hex } from "../core/auth.js";
import {
  type Card,
  LEGENDARY,
  RARITY_LABEL,
  type Rarity,
  cardByKey,
  drawCard,
  thanksEmail,
} from "../core/cards.js";
import { formatDate } from "../core/dates.js";
import { isEmail, normalizeEmail } from "../core/email.js";
import { type RawHtml, html, raw, toString } from "../core/html.js";
import { type NeedKind, isNeedKind } from "../core/needs.js";
import { checkText } from "../core/safety.js";
import { allow } from "./auth.js";

export const THANKS_LIMITS = { name: 40, note: 500, perProfilePerDay: 25 } as const;
const DAY = 24 * 60 * 60 * 1000;

export interface SentCard {
  id: string;
  helperName: string;
  needLabel: string;
  card: Card;
  createdAt: number;
}

export async function loadSentCards(db: D1Database, profileId: string): Promise<SentCard[]> {
  const rows = await db
    .prepare(
      "SELECT id, helper_name, need_label, card_key, created_at FROM thanks WHERE profile_id = ? ORDER BY created_at DESC LIMIT 20",
    )
    .bind(profileId)
    .all<{
      id: string;
      helper_name: string;
      need_label: string;
      card_key: string;
      created_at: number;
    }>();
  return rows.results.map((r) => ({
    id: r.id,
    helperName: r.helper_name,
    needLabel: r.need_label,
    card: cardByKey(r.card_key) ?? LEGENDARY,
    createdAt: r.created_at,
  }));
}

export type ThanksErrors = { field: "name" | "email" | "need" | "note"; message: string }[];

export function renderThanksSection(opts: {
  slug: string;
  needs: readonly { id: string; label: string }[];
  sent: readonly SentCard[];
  values?: { name: string; email: string; needId: string; note: string; markDone: boolean };
  errors?: ThanksErrors;
  justSent?: boolean;
}): RawHtml {
  const v = opts.values ?? { name: "", email: "", needId: "", note: "", markDone: true };
  const errors = opts.errors ?? [];
  const err = (f: ThanksErrors[number]["field"]): RawHtml | null => {
    const e = errors.find((x) => x.field === f);
    return e === undefined
      ? null
      : html`<p class="msg" id="${`thanks-${f}-msg`}"><span class="error"><strong>Fix: </strong>${e.message}</span></p>`;
  };
  const aria = (f: ThanksErrors[number]["field"]): RawHtml | null =>
    errors.some((x) => x.field === f)
      ? html` aria-describedby="${`thanks-${f}-msg`}" aria-invalid="true"`
      : null;
  return html`<section aria-labelledby="thanks-h" id="thanks" class="box">
<h2 id="thanks-h">Say thank you</h2>
${opts.justSent === true ? html`<p class="notice" role="status">Thank-you card sent.</p>` : null}
${errorList(
  "Not sent yet: please fix these",
  errors.map((e) => ({ field: `thanks-${e.field}`, message: e.message })),
  3,
)}
<p class="meta">Sends a thank-you card by email. Their email is used once to send it and never stored. A personal note makes the card legendary.</p>
<form method="post" action="${`/${opts.slug}/thanks`}">
<div class="field"><label for="thanks-name">Their first name</label>
<input id="thanks-name" name="name" value="${v.name}" maxlength="${String(THANKS_LIMITS.name)}" autocomplete="off"${aria("name")}>${err("name")}</div>
<div class="field"><label for="thanks-email">Their email</label>
<input id="thanks-email" name="email" type="email" value="${v.email}" autocomplete="off"${aria("email")}>${err("email")}</div>
<div class="field"><label for="thanks-need">What they helped with</label>
<select id="thanks-need" name="need"${aria("need")}><option value="">Choose…</option>${opts.needs.map(
    (n) =>
      html`<option value="${n.id}"${n.id === v.needId ? html` selected` : null}>${n.label}</option>`,
  )}</select>${err("need")}</div>
<div class="field"><label for="thanks-note">A personal note (optional)</label>
<textarea id="thanks-note" name="note" rows="3" maxlength="${String(THANKS_LIMITS.note)}"${aria("note")}>${v.note}</textarea>${err("note")}</div>
<div class="check"><input type="checkbox" id="thanks-done" name="done" value="1"${v.markDone ? html` checked` : null}><label for="thanks-done">Also mark that need "Done, thank you!"</label></div>
<button type="submit" class="primary">Send thank-you card</button>
</form>
${
  opts.sent.length === 0
    ? null
    : html`<h3>Sent</h3><ul class="members">${opts.sent.map(
        (
          c,
        ) => html`<li><strong>${c.helperName}</strong>: ${c.card.title} (${RARITY_LABEL[c.card.rarity]}), for ${c.needLabel} <span class="meta">${new Date(c.createdAt).toISOString().slice(0, 10)}</span>
<a href="${`/t/${c.id}`}">View</a>
<form method="post" action="${`/${opts.slug}/thanks`}" class="inline"><button type="submit" name="op" value="${`delete:${c.id}`}" aria-label="${`Delete the card sent to ${c.helperName}`}">Delete</button></form></li>`,
      )}</ul>`
}
</section>`;
}

/**
 * Draws a card for a need and returns the INSERT for it (not yet run), so it
 * can go in a batch. Notes make the card legendary.
 */
export function newCard(
  db: D1Database,
  v: {
    profileId: string;
    need: { kind: string; label: string };
    helperName: string;
    note: string | null;
    memberId: string | null;
    roll: number;
    now: number;
  },
): { id: string; statement: D1PreparedStatement } {
  const kind: NeedKind = isNeedKind(v.need.kind) ? v.need.kind : "other";
  const card = drawCard(kind, v.note !== null, v.roll);
  const id = randomToken();
  const statement = db
    .prepare(
      "INSERT INTO thanks (id, profile_id, need_kind, need_label, helper_name, note, card_key, rarity, created_at, member_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      id,
      v.profileId,
      kind,
      v.need.label,
      v.helperName,
      v.note,
      card.key,
      card.rarity,
      v.now,
      v.memberId,
    );
  return { id, statement };
}

export type SendResult =
  { kind: "sent" } | { kind: "invalid"; errors: ThanksErrors } | { kind: "limited" };

/** Owner-only: draw a card, store it (without the email), send the link, optionally mark the need done. */
export async function sendThanks(opts: {
  db: D1Database;
  profile: { id: string; displayName: string };
  form: FormData;
  cardUrlBase: string;
  send: ((email: { to: string; subject: string; text: string }) => Promise<void>) | null;
  today: string;
  now: number;
  roll: number;
}): Promise<SendResult> {
  const { db, form, now } = opts;
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const name = str("name").replace(/\s+/g, " ");
  const email = normalizeEmail(str("email"));
  const note = str("note").replace(/\r\n/g, "\n");
  const errors: ThanksErrors = [];
  if (name === "" || name.length > THANKS_LIMITS.name) {
    errors.push({
      field: "name",
      message: `Add their first name (up to ${String(THANKS_LIMITS.name)} characters).`,
    });
  }
  if (!isEmail(email))
    errors.push({ field: "email", message: "That doesn't look like an email address." });
  const need = await db
    .prepare("SELECT id, kind, label FROM needs WHERE id = ? AND profile_id = ?")
    .bind(str("need"), opts.profile.id)
    .first<{ id: string; kind: string; label: string }>();
  if (need === null) errors.push({ field: "need", message: "Pick what they helped with." });
  if (note.length > THANKS_LIMITS.note) {
    errors.push({
      field: "note",
      message: `Keep the note under ${String(THANKS_LIMITS.note)} characters.`,
    });
  }
  // The card page is public to anyone with the link, so the note follows the public page's rules.
  const issue = checkText(`${name}\n${note}`).issues[0];
  if (issue !== undefined)
    errors.push({ field: "note", message: `${issue.message} (“${issue.match}”)` });
  if (errors.length > 0 || need === null) return { kind: "invalid", errors };

  if (
    !(await allow(
      db,
      `thanks:${await sha256Hex(opts.profile.id)}`,
      THANKS_LIMITS.perProfilePerDay,
      DAY,
      now,
    ))
  ) {
    return { kind: "limited" };
  }

  const { id, statement } = newCard(db, {
    profileId: opts.profile.id,
    need,
    helperName: name,
    note: note === "" ? null : note,
    memberId: null,
    roll: opts.roll,
    now,
  });
  const statements = [statement];
  if (form.get("done") === "1") {
    statements.push(
      db
        .prepare(
          "UPDATE needs SET done_on = COALESCE(done_on, ?), updated_on = ? WHERE id = ? AND profile_id = ?",
        )
        .bind(opts.today, opts.today, need.id, opts.profile.id),
      // Thanked by hand: a claim on this need is settled, so no automatic second card.
      db
        .prepare("DELETE FROM claims WHERE need_id = ? AND profile_id = ?")
        .bind(need.id, opts.profile.id),
    );
  }
  await db.batch(statements);

  if (opts.send !== null) {
    try {
      await opts.send(
        thanksEmail({
          to: email,
          helperName: name,
          fromName: opts.profile.displayName,
          needLabel: need.label,
          link: `${opts.cardUrlBase}/t/${id}`,
        }),
      );
    } catch {
      console.error("thank-you email failed to send");
    }
  }
  return { kind: "sent" };
}

/** Deletes one sent card. Scoped to this page, so a forged id from another page deletes nothing. */
export async function deleteThanks(db: D1Database, profileId: string, op: string): Promise<void> {
  const m = /^delete:([A-Za-z0-9_-]{43})$/.exec(op);
  if (!m) return;
  await db
    .prepare("DELETE FROM thanks WHERE id = ? AND profile_id = ?")
    .bind(m[1], profileId)
    .run();
}

/* ---------- The card page ---------- */

const CARD_STYLES = `
:root { color-scheme: light dark; --fg: #111; --bg: #fff; --muted: #4a4a4a; --line: #c8c8c8; --link: #0b4fb3; --card: #fffaf0; }
@media (prefers-color-scheme: dark) { :root { --fg: #f2f2f2; --bg: #121212; --muted: #c4c4c4; --line: #555; --link: #9cc3ff; --card: #1e1b16; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 1.0625rem/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 30rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; text-align: center; }
h1 { font-size: 1.375rem; margin: 0 0 .5rem; }
.meta { color: var(--muted); font-size: .9375rem; }
details { margin: 1.5rem 0; }
summary { list-style: none; cursor: pointer; display: block; padding: 2.5rem 1rem; border: 3px dashed var(--fg); border-radius: 1rem; font-weight: 700; font-size: 1.25rem; }
summary::-webkit-details-marker { display: none; }
summary .seal { display: block; font-size: 3rem; margin-bottom: .5rem; }
details[open] summary { display: none; }
.card { background: var(--card); border: 3px solid var(--fg); border-radius: 1rem; padding: 1.5rem 1rem; animation: reveal .6s ease-out; }
.card.rare { border-style: double; border-width: 6px; }
.card.legendary { border-style: double; border-width: 8px; }
.card .emoji { font-size: 4rem; line-height: 1; display: block; margin-bottom: .5rem; }
.card h2 { font-size: 1.75rem; margin: .25rem 0; }
.card .rarity { font-weight: 700; text-transform: uppercase; letter-spacing: .08em; font-size: .875rem; }
.card .note { white-space: pre-wrap; text-align: left; border-left: 4px solid var(--fg); padding-left: .75rem; margin: 1rem 0 0; }
@keyframes reveal { from { transform: rotateY(90deg) scale(.9); opacity: 0; } to { transform: none; opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .card { animation: none; } }
ul.links { list-style: none; padding: 0; margin: 1.5rem 0 0; }
ul.links li { margin: 0 0 .75rem; }
ul.links a { display: block; min-height: 3rem; padding: .75rem 1rem; border: 2px solid currentColor; border-radius: .5rem; color: var(--link); font-weight: 700; }
a { color: var(--link); }
:focus-visible { outline: 3px solid var(--fg); outline-offset: 2px; }
`.trim();

export interface CardView {
  id: string;
  helperName: string;
  needLabel: string;
  note: string | null;
  card: Card;
  rarity: Rarity;
  createdAt: number;
  profile: { slug: string; displayName: string };
}

/**
 * A card for its private page (/t/<id>). The 256-bit id is the only key: anyone with the link can see
 * it, and nobody can guess one.
 */
export async function loadCard(db: D1Database, id: string): Promise<CardView | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(id)) return null;
  const r = await db
    .prepare(
      "SELECT t.id, t.helper_name, t.need_label, t.note, t.card_key, t.rarity, t.created_at, p.slug, p.display_name FROM thanks t JOIN profiles p ON p.id = t.profile_id WHERE t.id = ?",
    )
    .bind(id)
    .first<{
      id: string;
      helper_name: string;
      need_label: string;
      note: string | null;
      card_key: string;
      rarity: string;
      created_at: number;
      slug: string;
      display_name: string;
    }>();
  if (r === null) return null;
  const card = cardByKey(r.card_key) ?? LEGENDARY;
  return {
    id: r.id,
    helperName: r.helper_name,
    needLabel: r.need_label,
    note: r.note,
    card,
    rarity: card.rarity,
    createdAt: r.created_at,
    profile: { slug: r.slug, displayName: r.display_name },
  };
}

export function renderCardPage(v: CardView, cardUrl: string, profileUrl: string): string {
  const date = new Date(v.createdAt).toISOString().slice(0, 10);
  const shareText = `${v.profile.displayName} sent me a thank-you card`;
  return toString(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>A thank-you card for ${v.helperName}</title>
<meta name="robots" content="noindex">
<style>${raw(CARD_STYLES)}</style>
</head>
<body>
<main>
<h1>${v.helperName}, ${v.profile.displayName} sent you something</h1>
<p class="meta">For helping with: ${v.needLabel}</p>
<details>
<summary><span class="seal" aria-hidden="true">🎁</span>Tap to open your card</summary>
<div class="${`card ${v.rarity}`}">
<span class="emoji" aria-hidden="true">${v.card.emoji}</span>
<p class="rarity">${RARITY_LABEL[v.rarity]}</p>
<h2>${v.card.title}</h2>
<p>${v.card.line}</p>
${v.note === null ? null : html`<p class="note">${v.note}</p>`}
<p class="meta">With thanks from ${v.profile.displayName}, <time datetime="${date}">${formatDate(date)}</time></p>
</div>
</details>
<ul class="links">
<li><a href="${`sms:?&body=${encodeURIComponent(`${shareText}: ${cardUrl}`)}`}">Text this card<span aria-hidden="true"> →</span></a></li>
<li><a href="${`mailto:?subject=${encodeURIComponent(shareText)}&body=${encodeURIComponent(`${cardUrl}\n`)}`}">Email this card<span aria-hidden="true"> →</span></a></li>
<li><a href="${profileUrl}">See what helps ${v.profile.displayName} now<span aria-hidden="true"> →</span></a></li>
</ul>
</main>
</body>
</html>`);
}
