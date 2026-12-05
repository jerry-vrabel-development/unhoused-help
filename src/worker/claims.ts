import { sha256Hex } from "../core/auth.js";
import { type Card, LEGENDARY, RARITY_LABEL, type Rarity, cardByKey } from "../core/cards.js";
import { type RawHtml, html } from "../core/html.js";
import { checkText } from "../core/safety.js";
import { ownerFirstName } from "../core/thread.js";
import { allow } from "./auth.js";
import { THANKS_LIMITS, newCard } from "./thanks.js";
import { forgetConversation } from "./dm.js";
import type { Viewer } from "./thread.js";

/** Most claim alerts emailed to one page owner a day. */
export const CLAIM_ALERTS_PER_DAY = 20;

/** Claims: "I've got this" on an open need, so the support team doesn't double up. */

export const MAX_OPEN_CLAIMS = 5;

export interface TeamNeed {
  id: string;
  label: string;
  claimerId: string | null;
  /** null when unclaimed. */
  claimerName: string | null;
}

/** Open, shown needs in page order, with who (if anyone) has claimed each one. */
export async function loadTeamNeeds(db: D1Database, profileId: string): Promise<TeamNeed[]> {
  const rows = await db
    .prepare(
      `SELECT n.id, n.label, c.member_id, m.display_name
       FROM needs n
       LEFT JOIN claims c ON c.need_id = n.id
       LEFT JOIN members m ON m.id = c.member_id AND m.status = 'active'
       WHERE n.profile_id = ? AND n.active = 1 AND n.done_on IS NULL
       ORDER BY n.position, n.rowid`,
    )
    .bind(profileId)
    .all<{ id: string; label: string; member_id: string | null; display_name: string | null }>();
  return rows.results.map((r) => ({
    id: r.id,
    label: r.label,
    claimerId: r.display_name === null ? null : r.member_id,
    claimerName: r.display_name,
  }));
}

/** need id → claimer's name, for the editor. */
export async function loadClaimNames(
  db: D1Database,
  profileId: string,
): Promise<ReadonlyMap<string, string>> {
  const rows = await db
    .prepare(
      `SELECT c.need_id, m.display_name FROM claims c
       JOIN members m ON m.id = c.member_id AND m.status = 'active'
       WHERE c.profile_id = ?`,
    )
    .bind(profileId)
    .all<{ need_id: string; display_name: string }>();
  return new Map(rows.results.map((r) => [r.need_id, r.display_name]));
}

const NEED_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type ClaimResult = "claimed" | "taken" | "limit" | "gone";

/**
 * A member says "I've got this". One claimer per need: two members tapping at once still make one
 * claim (the insert does nothing on conflict). A member can hold MAX_OPEN_CLAIMS at a time. "gone"
 * means the need was met, hidden or removed; "taken" means someone else has it.
 */
export async function claimNeed(
  db: D1Database,
  profileId: string,
  memberId: string,
  needId: string,
  now: number,
): Promise<ClaimResult> {
  if (!NEED_ID.test(needId)) return "gone";
  const open = await db
    .prepare("SELECT COUNT(*) AS n FROM claims WHERE profile_id = ? AND member_id = ?")
    .bind(profileId, memberId)
    .first<{ n: number }>();
  if ((open?.n ?? 0) >= MAX_OPEN_CLAIMS) return "limit";
  // Only an open, shown need of this profile can be claimed, and only once.
  const inserted = await db
    .prepare(
      `INSERT INTO claims (need_id, profile_id, member_id, created_at)
       SELECT id, profile_id, ?, ? FROM needs
       WHERE id = ? AND profile_id = ? AND active = 1 AND done_on IS NULL
       ON CONFLICT(need_id) DO NOTHING RETURNING need_id`,
    )
    .bind(memberId, now, needId, profileId)
    .first<{ need_id: string }>();
  if (inserted !== null) return "claimed";
  const exists = await db
    .prepare(
      "SELECT 1 AS x FROM needs WHERE id = ? AND profile_id = ? AND active = 1 AND done_on IS NULL",
    )
    .bind(needId, profileId)
    .first();
  return exists === null ? "gone" : "taken";
}

/** A member releases their own claim; the owner can release anyone's. */
export async function releaseNeed(
  db: D1Database,
  profileId: string,
  viewer: Viewer,
  needId: string,
): Promise<boolean> {
  if (!NEED_ID.test(needId)) return false;
  const r =
    viewer.kind === "owner"
      ? await db
          .prepare("DELETE FROM claims WHERE need_id = ? AND profile_id = ?")
          .bind(needId, profileId)
          .run()
      : await db
          .prepare("DELETE FROM claims WHERE need_id = ? AND profile_id = ? AND member_id = ?")
          .bind(needId, profileId, viewer.id)
          .run();
  return r.meta.changes > 0;
}

/** What leaving or being removed does to claims and cards. */
export function forgetMemberStatements(db: D1Database, memberId: string): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM claims WHERE member_id = ?").bind(memberId),
    db.prepare("UPDATE thanks SET member_id = NULL WHERE member_id = ?").bind(memberId),
    forgetConversation(db, memberId),
    db.prepare("DELETE FROM member_badges WHERE member_id = ?").bind(memberId),
  ];
}

const DAY = 24 * 60 * 60 * 1000;

const RARITY_WORD: Readonly<Record<Rarity, string>> = {
  common: "common",
  rare: "rare",
  legendary: "legendary",
};

/**
 * Every claimed need that is now met earns its claimer a thank-you card, and
 * the claim is settled. The card waits, sealed, on the member's team page (no
 * email). Claims by people no longer on the team are just removed.
 * Returns the names of the members who got a card.
 */
export async function thankClaimers(opts: {
  db: D1Database;
  profileId: string;
  now: number;
  roll: () => number;
}): Promise<string[]> {
  const { db, profileId, now } = opts;
  const rows = await db
    .prepare(
      `SELECT c.need_id, n.kind, n.label, m.id AS member_id, m.display_name
       FROM claims c
       JOIN needs n ON n.id = c.need_id
       LEFT JOIN members m ON m.id = c.member_id AND m.status = 'active'
       WHERE c.profile_id = ? AND n.done_on IS NOT NULL`,
    )
    .bind(profileId)
    .all<{
      need_id: string;
      kind: string;
      label: string;
      member_id: string | null;
      display_name: string | null;
    }>();
  const thanked: string[] = [];
  for (const r of rows.results) {
    const settle = db
      .prepare("DELETE FROM claims WHERE need_id = ? AND profile_id = ?")
      .bind(r.need_id, profileId);
    if (r.member_id === null || r.display_name === null) {
      await settle.run();
      continue;
    }
    const { statement } = newCard(db, {
      profileId,
      need: { kind: r.kind, label: r.label },
      helperName: r.display_name,
      note: null,
      memberId: r.member_id,
      roll: opts.roll(),
      now,
    });
    await db.batch([statement, settle]);
    thanked.push(r.display_name);
  }
  return thanked;
}

/**
 * Owner, from the team page: mark a claimed need met and thank its claimer in
 * one tap. Returns the names thanked (empty if the need wasn't open and claimed).
 */
export async function markMetAndThank(opts: {
  db: D1Database;
  profileId: string;
  needId: string;
  today: string;
  now: number;
  roll: () => number;
}): Promise<string[]> {
  if (!NEED_ID.test(opts.needId)) return [];
  const r = await opts.db
    .prepare(
      `UPDATE needs SET done_on = ?, updated_on = ?
       WHERE id = ? AND profile_id = ? AND active = 1 AND done_on IS NULL
         AND EXISTS (SELECT 1 FROM claims c WHERE c.need_id = needs.id)`,
    )
    .bind(opts.today, opts.today, opts.needId, opts.profileId)
    .run();
  if (r.meta.changes === 0) return [];
  return thankClaimers(opts);
}

/** "What it's for" when a card isn't tied to one need. */
export const GENERAL_THANKS = { id: "general", kind: "other", label: "Being on the support team" };

export type MemberCardResult =
  { kind: "sent"; name: string } | { kind: "invalid"; message: string } | { kind: "limited" };

/** Owner, from the team page: send a member a card in the app, with or without a claim. */
export async function sendMemberCard(opts: {
  db: D1Database;
  profileId: string;
  form: FormData;
  now: number;
  roll: number;
}): Promise<MemberCardResult> {
  const { db, form } = opts;
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const member = await db
    .prepare(
      "SELECT id, display_name FROM members WHERE id = ? AND profile_id = ? AND status = 'active'",
    )
    .bind(str("member"), opts.profileId)
    .first<{ id: string; display_name: string }>();
  if (member === null) return { kind: "invalid", message: "Pick who the card is for." };
  const needId = str("need");
  const need =
    needId === GENERAL_THANKS.id
      ? GENERAL_THANKS
      : await db
          .prepare("SELECT id, kind, label FROM needs WHERE id = ? AND profile_id = ?")
          .bind(needId, opts.profileId)
          .first<{ id: string; kind: string; label: string }>();
  if (need === null) return { kind: "invalid", message: "Pick what it's for." };
  const note = str("note").replace(/\r\n?/g, "\n");
  if (note.length > THANKS_LIMITS.note) {
    return {
      kind: "invalid",
      message: `Keep the note under ${String(THANKS_LIMITS.note)} characters.`,
    };
  }
  // A card can be shared by its link, so the note follows the public page's rules.
  const issue = checkText(note).issues[0];
  if (issue !== undefined) {
    return { kind: "invalid", message: `${issue.message} (“${issue.match}”)` };
  }
  const key = `thanks:${await sha256Hex(opts.profileId)}`;
  if (!(await allow(db, key, THANKS_LIMITS.perProfilePerDay, DAY, opts.now))) {
    return { kind: "limited" };
  }
  const { statement } = newCard(db, {
    profileId: opts.profileId,
    need,
    helperName: member.display_name,
    note: note === "" ? null : note,
    memberId: member.id,
    roll: opts.roll,
    now: opts.now,
  });
  await statement.run();
  return { kind: "sent", name: member.display_name };
}

/** A member opens one of their sealed cards. */
export async function openCard(
  db: D1Database,
  profileId: string,
  memberId: string,
  cardId: string,
  now: number,
): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(cardId)) return false;
  const r = await db
    .prepare(
      "UPDATE thanks SET opened_at = COALESCE(opened_at, ?) WHERE id = ? AND profile_id = ? AND member_id = ?",
    )
    .bind(now, cardId, profileId, memberId)
    .run();
  return r.meta.changes > 0;
}

export interface MyCard {
  id: string;
  card: Card;
  needLabel: string;
  note: string | null;
  createdAt: number;
  opened: boolean;
}

export async function loadMyCards(
  db: D1Database,
  profileId: string,
  memberId: string,
): Promise<MyCard[]> {
  const rows = await db
    .prepare(
      `SELECT id, card_key, need_label, note, created_at, opened_at FROM thanks
       WHERE profile_id = ? AND member_id = ? ORDER BY created_at DESC LIMIT 100`,
    )
    .bind(profileId, memberId)
    .all<{
      id: string;
      card_key: string;
      need_label: string;
      note: string | null;
      created_at: number;
      opened_at: number | null;
    }>();
  return rows.results.map((r) => ({
    id: r.id,
    card: cardByKey(r.card_key) ?? LEGENDARY,
    needLabel: r.need_label,
    note: r.note,
    createdAt: r.created_at,
    opened: r.opened_at !== null,
  }));
}

/** Active members, for the owner's "Send a card" box. */
export async function loadActiveMembers(
  db: D1Database,
  profileId: string,
): Promise<{ id: string; name: string }[]> {
  const rows = await db
    .prepare(
      "SELECT id, display_name FROM members WHERE profile_id = ? AND status = 'active' ORDER BY display_name COLLATE NOCASE",
    )
    .bind(profileId)
    .all<{ id: string; display_name: string }>();
  return rows.results.map((r) => ({ id: r.id, name: r.display_name }));
}

/** Every shown need, open or met, for "what it's for". */
export async function loadCardNeeds(
  db: D1Database,
  profileId: string,
): Promise<{ id: string; label: string }[]> {
  const rows = await db
    .prepare(
      "SELECT id, label FROM needs WHERE profile_id = ? AND active = 1 ORDER BY done_on IS NOT NULL, position, rowid",
    )
    .bind(profileId)
    .all<{ id: string; label: string }>();
  return rows.results;
}

export function renderNeedsSection(
  slug: string,
  displayName: string,
  needs: readonly TeamNeed[],
  viewer: Viewer,
): RawHtml {
  const owner = ownerFirstName(displayName);
  const action = `/${slug}/team`;
  const status = (n: TeamNeed): RawHtml => {
    if (n.claimerName === null) return html`Open`;
    if (viewer.kind === "member" && n.claimerId === viewer.id) {
      return html`<strong>You're on it.</strong>`;
    }
    return html`<strong>${n.claimerName}</strong> is on it.`;
  };
  const buttons = (n: TeamNeed): RawHtml | null => {
    if (n.claimerName === null) {
      return viewer.kind === "member"
        ? html`<button type="submit" name="op" value="${`claim:${n.id}`}" aria-label="${`I've got this: ${n.label}`}">I've got this</button>`
        : null;
    }
    if (viewer.kind === "owner") {
      return html`<button type="submit" name="op" value="${`met:${n.id}`}" class="primary">Mark met and thank ${n.claimerName}</button>
<button type="submit" name="op" value="${`release:${n.id}`}" aria-label="${`Release ${n.label}`}">Release</button>`;
    }
    if (n.claimerId !== viewer.id) return null;
    return html`<button type="submit" name="op" value="${`release:${n.id}`}" aria-label="${`Release ${n.label}`}">Release it</button>`;
  };
  return html`<section aria-labelledby="needs-h">
<h2 id="needs-h">What needs covering</h2>
<p class="meta">${
    viewer.kind === "member"
      ? `Say "I've got this" so nobody doubles up. When ${owner} marks it met, a thank-you card shows up here for you.`
      : `Members say "I've got this" here. When it's done, tap "Mark met and thank" and their card waits for them on this page.`
  }</p>
${
  needs.length === 0
    ? html`<p class="meta">Nothing open right now.</p>`
    : html`<ol class="posts">${needs.map((n) => {
        const b = buttons(n);
        return html`<li class="post"><p class="body"><strong>${n.label}</strong></p>
<p class="meta">${status(n)}</p>
${b === null ? null : html`<form method="post" action="${action}" class="row">${b}</form>`}</li>`;
      })}</ol>`
}
</section>`;
}

/** The owner's box for sending a member a card in the app. */
export function renderSendCard(opts: {
  slug: string;
  members: readonly { id: string; name: string }[];
  needs: readonly { id: string; label: string }[];
  error?: string | null;
}): RawHtml | null {
  if (opts.members.length === 0) return null;
  return html`<section aria-labelledby="send-card-h" class="box">
<h2 id="send-card-h">Send a thank-you card</h2>
<p class="meta">It shows up sealed at the top of their team page. A note makes it legendary.</p>
${opts.error === null || opts.error === undefined ? null : html`<p class="notice" role="alert"><strong>Fix: </strong>${opts.error}</p>`}
<form method="post" action="${`/${opts.slug}/team`}">
<div class="field"><label for="card-member">For</label>
<select id="card-member" name="member">${opts.members.map((m) => html`<option value="${m.id}">${m.name}</option>`)}</select></div>
<div class="field"><label for="card-need">What it's for</label>
<select id="card-need" name="need"><option value="${GENERAL_THANKS.id}">${GENERAL_THANKS.label}</option>${opts.needs.map((n) => html`<option value="${n.id}">${n.label}</option>`)}</select></div>
<div class="field"><label for="card-note">Note (optional)</label>
<textarea id="card-note" name="note" rows="3" maxlength="${String(THANKS_LIMITS.note)}"></textarea></div>
<button type="submit" name="op" value="send-card" class="primary">Send card</button>
</form>
</section>`;
}

/** The face of a card, as revealed. Rarity is said in words; the border style is extra. */
function cardFace(c: MyCard, fromName: string, timeZone: string): RawHtml {
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(c.createdAt));
  return html`<div class="${`card ${c.card.rarity}`}">
<span class="emoji" aria-hidden="true">${c.card.emoji}</span>
<p class="rarity">${RARITY_LABEL[c.card.rarity]}</p>
<h3>${c.card.title}</h3>
<p>${c.card.line}</p>
${c.note === null ? null : html`<p class="note">${c.note}</p>`}
<p class="meta">For ${c.needLabel}. With thanks from ${fromName}, ${date}.</p>
</div>`;
}

/**
 * Sealed cards go at the very top of a member's team page. Opening one posts,
 * marks it opened, and comes back with that card revealed (`revealedId`).
 */
export function renderSealedCards(opts: {
  slug: string;
  ownerName: string;
  cards: readonly MyCard[];
  revealedId: string | null;
  timeZone: string;
}): RawHtml | null {
  const sealed = opts.cards.filter((c) => !c.opened);
  const revealed = opts.cards.find((c) => c.id === opts.revealedId && c.opened);
  if (sealed.length === 0 && revealed === undefined) return null;
  const heading =
    sealed.length === 0
      ? "Your new card"
      : `${opts.ownerName} sent you ${sealed.length === 1 ? "a thank-you card" : `${String(sealed.length)} thank-you cards`}`;
  return html`<section aria-labelledby="gift-h" class="gifts">
<h2 id="gift-h">${heading}</h2>
${revealed === undefined ? null : html`<div role="status">${cardFace(revealed, opts.ownerName, opts.timeZone)}</div>`}
${sealed.map(
  (c) => html`<form method="post" action="${`/${opts.slug}/team`}" class="sealed">
<button type="submit" name="op" value="${`open-card:${c.id}`}"><span class="seal" aria-hidden="true">🎁</span>Open your card<span class="for">For ${c.needLabel}</span></button>
</form>`,
)}
</section>`;
}

/** Every card a member has opened, as a small collection. */
export function renderMyCards(cards: readonly MyCard[]): RawHtml | null {
  const opened = cards.filter((c) => c.opened);
  if (opened.length === 0) return null;
  const count = (r: Rarity) => opened.filter((c) => c.card.rarity === r).length;
  const parts = (["legendary", "rare", "common"] as const)
    .filter((r) => count(r) > 0)
    .map((r) => `${String(count(r))} ${RARITY_WORD[r]}`);
  return html`<section aria-labelledby="cards-h">
<h2 id="cards-h">Your thank-you cards</h2>
<p class="meta">${String(opened.length)} ${opened.length === 1 ? "card" : "cards"}: ${parts.join(", ")}.</p>
<ul class="members">${opened.map(
    (c) =>
      html`<li><span aria-hidden="true">${c.card.emoji} </span><a href="${`/t/${c.id}`}">${c.card.title}</a> (${RARITY_WORD[c.card.rarity]}), for ${c.needLabel}</li>`,
  )}</ul>
<p class="meta">Each card has its own page you can share.</p>
</section>`;
}
