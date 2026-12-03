import {
  type Badge,
  GIVEN_BADGES,
  GIVEN_KEYS,
  badgesFor,
  isGivenKey,
  nextMilestone,
} from "../core/badges.js";
import { randomToken } from "../core/auth.js";
import { type RawHtml, html } from "../core/html.js";

/**
 * Badges between a helper and the page owner: the helper sees their own, the owner sees
 * everyone's and gives some by hand. Nobody else sees them.
 */

export interface HelperBadges {
  memberId: string;
  name: string;
  helps: number;
  badges: Badge[];
  given: string[];
}

/** Badges for every active member of a page, or for one member when memberId is given. */
export async function loadBadges(
  db: D1Database,
  profileId: string,
  now: number,
  memberId?: string,
): Promise<HelperBadges[]> {
  const only = memberId === undefined ? "" : " AND m.id = ?";
  const binds = memberId === undefined ? [profileId] : [profileId, memberId];
  const [members, cards, given] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT m.id, m.display_name, COALESCE(m.decided_at, m.created_at) AS approved_at FROM members m
         WHERE m.profile_id = ? AND m.status = 'active'${only} ORDER BY m.display_name COLLATE NOCASE`,
      )
      .bind(...binds),
    db
      .prepare(
        `SELECT t.member_id, t.need_kind FROM thanks t JOIN members m ON m.id = t.member_id
         WHERE m.profile_id = ? AND m.status = 'active'${only}`,
      )
      .bind(...binds),
    db
      .prepare(
        `SELECT b.member_id, b.badge_key FROM member_badges b JOIN members m ON m.id = b.member_id
         WHERE m.profile_id = ?${only} ORDER BY b.created_at`,
      )
      .bind(...binds),
  ]);
  const kindsBy = new Map<string, string[]>();
  for (const r of cards?.results ?? []) {
    const id = String(r.member_id);
    kindsBy.set(id, [...(kindsBy.get(id) ?? []), String(r.need_kind)]);
  }
  const givenBy = new Map<string, string[]>();
  for (const r of given?.results ?? []) {
    const id = String(r.member_id);
    givenBy.set(id, [...(givenBy.get(id) ?? []), String(r.badge_key)]);
  }
  return (members?.results ?? []).map((r) => {
    const id = String(r.id);
    const kinds = kindsBy.get(id) ?? [];
    const g = givenBy.get(id) ?? [];
    return {
      memberId: id,
      name: String(r.display_name),
      helps: kinds.length,
      badges: badgesFor(
        {
          cardKinds: kinds,
          approvedAt: typeof r.approved_at === "number" ? r.approved_at : null,
          given: g,
        },
        now,
      ),
      given: g,
    };
  });
}

export type BadgeAction = "given" | "taken" | null;

/** Owner ops: "give-badge:<member id>" with a badge field, or "take-badge:<member id>:<key>". */
export async function applyBadgeAction(
  db: D1Database,
  profileId: string,
  op: string,
  badge: unknown,
  now: number,
): Promise<BadgeAction> {
  const give = /^give-badge:(m-[A-Za-z0-9_-]{16})$/.exec(op);
  if (give?.[1] !== undefined) {
    if (!isGivenKey(badge)) return null;
    const r = await db
      .prepare(
        "INSERT INTO member_badges (id, profile_id, member_id, badge_key, created_at) SELECT ?, ?, id, ?, ? FROM members WHERE id = ? AND profile_id = ? AND status = 'active' ON CONFLICT DO NOTHING",
      )
      .bind(`b-${randomToken().slice(0, 16)}`, profileId, badge, now, give[1], profileId)
      .run();
    return r.meta.changes > 0 ? "given" : null;
  }
  const take = /^take-badge:(m-[A-Za-z0-9_-]{16}):([a-z-]{1,40})$/.exec(op);
  if (take?.[1] !== undefined && take[2] !== undefined) {
    const r = await db
      .prepare("DELETE FROM member_badges WHERE profile_id = ? AND member_id = ? AND badge_key = ?")
      .bind(profileId, take[1], take[2])
      .run();
    return r.meta.changes > 0 ? "taken" : null;
  }
  return null;
}

function badgeList(badges: readonly Badge[]): RawHtml {
  return html`<ul class="badges">${badges.map(
    (b) =>
      html`<li><span aria-hidden="true">${b.symbol} </span><strong>${b.name}</strong><br><span class="meta">${b.why}</span></li>`,
  )}</ul>`;
}

function progress(helps: number): RawHtml | null {
  const next = nextMilestone(helps);
  if (next === null) return null;
  return html`<p class="meta">${next.toGo === 1 ? "1 more need met" : `${String(next.toGo)} more needs met`} for <strong>${next.name}</strong>.</p>`;
}

/** A helper's own badges, on their team page. Only they see this. */
export function renderMyBadges(h: HelperBadges, ownerName: string): RawHtml {
  return html`<section aria-labelledby="my-badges-h" class="box">
<h2 id="my-badges-h">Your badges</h2>
<p class="meta">Just between you and ${ownerName}. Nobody else on the team sees them.</p>
${h.badges.length === 0 ? html`<p>None yet. Your first comes the first time you help meet a need.</p>` : badgeList(h.badges)}
${progress(h.helps)}
</section>`;
}

/** Every helper's badges for the page owner, with a way to give one by hand. */
export function renderTeamBadges(opts: {
  slug: string;
  helpers: readonly HelperBadges[];
  notice: string | null;
}): RawHtml {
  const action = `/${opts.slug}/team`;
  return html`<section aria-labelledby="team-badges-h" class="box" id="badges">
<h2 id="team-badges-h">Your helpers' badges</h2>
<p class="meta">Only you and each helper see their badges. Most are earned by helping; you can also give one.</p>
${opts.notice === null ? null : html`<p class="notice" role="status">${opts.notice}</p>`}
${
  opts.helpers.length === 0
    ? html`<p>No one on the team yet.</p>`
    : opts.helpers.map(
        (h) => html`<div class="member">
<h3>${h.name}</h3>
${h.badges.length === 0 ? html`<p class="meta">No badges yet.</p>` : badgeList(h.badges)}
${progress(h.helps)}
${h.given.map(
  (key) =>
    html`<form method="post" action="${action}" class="row"><button type="submit" name="op" value="${`take-badge:${h.memberId}:${key}`}">Take back "${GIVEN_BADGES[key]?.name ?? key}" from ${h.name}</button></form>`,
)}
${
  GIVEN_KEYS.every((k) => h.given.includes(k))
    ? null
    : html`<form method="post" action="${action}" class="row">
<label for="${`give-${h.memberId}`}">Give ${h.name} a badge</label>
<select id="${`give-${h.memberId}`}" name="badge">${GIVEN_KEYS.filter(
        (k) => !h.given.includes(k),
      ).map((k) => html`<option value="${k}">${GIVEN_BADGES[k]?.name ?? k}</option>`)}</select>
<button type="submit" name="op" value="${`give-badge:${h.memberId}`}">Give badge</button>
</form>`
}
</div>`,
      )
}
</section>`;
}
