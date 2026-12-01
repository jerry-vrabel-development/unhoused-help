import { LEGENDARY, RARITY_LABEL, cardByKey, thanksEmail } from "../core/cards.js";
import { type RawHtml, html } from "../core/html.js";
import { ownerFirstName } from "../core/thread.js";
import { newCard } from "./thanks.js";
import type { Viewer } from "./thread.js";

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
  ];
}

/**
 * After the owner saves: every claimed need that is now met earns its
 * claimer a thank-you card (by email, and listed on their team page), and the
 * claim is settled. Claims by people no longer on the team are just removed.
 * Returns how many cards were sent.
 */
export async function thankClaimers(opts: {
  db: D1Database;
  profile: { id: string; displayName: string };
  cardUrlBase: string;
  send: ((email: { to: string; subject: string; text: string }) => Promise<void>) | null;
  now: number;
  roll: () => number;
}): Promise<number> {
  const { db, profile, now } = opts;
  const rows = await db
    .prepare(
      `SELECT c.need_id, n.kind, n.label, m.id AS member_id, m.email, m.display_name
       FROM claims c
       JOIN needs n ON n.id = c.need_id
       LEFT JOIN members m ON m.id = c.member_id AND m.status = 'active'
       WHERE c.profile_id = ? AND n.done_on IS NOT NULL`,
    )
    .bind(profile.id)
    .all<{
      need_id: string;
      kind: string;
      label: string;
      member_id: string | null;
      email: string | null;
      display_name: string | null;
    }>();
  let sent = 0;
  for (const r of rows.results) {
    const settle = db
      .prepare("DELETE FROM claims WHERE need_id = ? AND profile_id = ?")
      .bind(r.need_id, profile.id);
    if (r.member_id === null || r.email === null || r.display_name === null) {
      await settle.run();
      continue;
    }
    const { id, statement } = newCard(db, {
      profileId: profile.id,
      need: { kind: r.kind, label: r.label },
      helperName: r.display_name,
      note: null,
      memberId: r.member_id,
      roll: opts.roll(),
      now,
    });
    await db.batch([statement, settle]);
    sent++;
    if (opts.send !== null) {
      try {
        await opts.send(
          thanksEmail({
            to: r.email,
            helperName: r.display_name,
            fromName: profile.displayName,
            needLabel: r.label,
            link: `${opts.cardUrlBase}/t/${id}`,
          }),
        );
      } catch {
        console.error("thank-you email failed to send");
      }
    }
  }
  return sent;
}

export interface MyCard {
  id: string;
  title: string;
  rarity: string;
  needLabel: string;
}

export async function loadMyCards(
  db: D1Database,
  profileId: string,
  memberId: string,
): Promise<MyCard[]> {
  const rows = await db
    .prepare(
      "SELECT id, card_key, need_label FROM thanks WHERE profile_id = ? AND member_id = ? ORDER BY created_at DESC LIMIT 50",
    )
    .bind(profileId, memberId)
    .all<{ id: string; card_key: string; need_label: string }>();
  return rows.results.map((r) => {
    const card = cardByKey(r.card_key) ?? LEGENDARY;
    return {
      id: r.id,
      title: card.title,
      rarity: RARITY_LABEL[card.rarity],
      needLabel: r.need_label,
    };
  });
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
    if (viewer.kind === "member" && n.claimerId === viewer.id)
      return html`<strong>You're on it.</strong>`;
    return html`<strong>${n.claimerName}</strong> is on it.`;
  };
  const button = (n: TeamNeed): RawHtml | null => {
    if (n.claimerName === null) {
      return viewer.kind === "member"
        ? html`<button type="submit" name="op" value="${`claim:${n.id}`}" aria-label="${`I've got this: ${n.label}`}">I've got this</button>`
        : null;
    }
    const mine = viewer.kind === "member" && n.claimerId === viewer.id;
    if (!mine && viewer.kind !== "owner") return null;
    return html`<button type="submit" name="op" value="${`release:${n.id}`}" aria-label="${`Release ${n.label}`}">${mine ? "Release it" : "Release"}</button>`;
  };
  return html`<section aria-labelledby="needs-h">
<h2 id="needs-h">What needs covering</h2>
<p class="meta">${
    viewer.kind === "member"
      ? `Say "I've got this" so nobody doubles up. When ${owner} marks it met, you get a thank-you card.`
      : `Members say "I've got this" here. When you mark a claimed need met in the editor, they get a thank-you card automatically.`
  }</p>
${
  needs.length === 0
    ? html`<p class="meta">Nothing open right now.</p>`
    : html`<ol class="posts">${needs.map((n) => {
        const b = button(n);
        return html`<li class="post"><p class="body"><strong>${n.label}</strong></p>
<p class="meta">${status(n)}</p>
${b === null ? null : html`<form method="post" action="${action}" class="inline-end">${b}</form>`}</li>`;
      })}</ol>`
}
</section>`;
}

export function renderMyCards(cards: readonly MyCard[]): RawHtml | null {
  if (cards.length === 0) return null;
  return html`<section aria-labelledby="cards-h">
<h2 id="cards-h">Your thank-you cards</h2>
<ul class="members">${cards.map(
    (c) =>
      html`<li><a href="${`/t/${c.id}`}">${c.title}</a> (${c.rarity}), for ${c.needLabel}</li>`,
  )}</ul>
</section>`;
}
