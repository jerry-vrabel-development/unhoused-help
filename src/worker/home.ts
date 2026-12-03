import { installBox } from "./install.js";
import { type RawHtml, html } from "../core/html.js";
import { ownerFirstName } from "../core/thread.js";
import { page } from "./layout.js";
import { type FirstStep, firstSteps, showFirstSteps } from "../core/firststeps.js";
import { LINK_RULES } from "../core/links.js";

/** The owner's Home tab: what's waiting for them, and their page at a glance. */

export interface HomeData {
  displayName: string;
  pendingJoins: number;
  /** Open needs someone on the team has said "I've got this" for. */
  claimed: { label: string; name: string }[];
  openNeeds: number;
  metNeeds: number;
  members: number;
  /** Private messages from members the owner hasn't read. */
  unread: number;
  /** An avatar or a photo is set. */
  hasPicture: boolean;
  /** Payment links (Venmo, Cash App, GoFundMe, Stripe). */
  givingLinks: number;
}

/** The payment link kinds, from the link rules (constants, safe to put in SQL). */
const GIVING_KINDS = Object.entries(LINK_RULES)
  .filter(([, rule]) => rule.payment)
  .map(([kind]) => `'${kind}'`)
  .join(", ");

export async function loadHome(db: D1Database, profileId: string): Promise<HomeData | null> {
  const p = await db
    .prepare("SELECT display_name FROM profiles WHERE id = ?")
    .bind(profileId)
    .first<{ display_name: string }>();
  if (p === null) return null;
  const [counts, claimed] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM members WHERE profile_id = ?1 AND status = 'pending') AS pending,
           (SELECT COUNT(*) FROM members WHERE profile_id = ?1 AND status = 'active') AS members,
           (SELECT COUNT(*) FROM needs WHERE profile_id = ?1 AND active = 1 AND done_on IS NULL) AS open,
           (SELECT COUNT(*) FROM needs WHERE profile_id = ?1 AND active = 1 AND done_on IS NOT NULL) AS met,
           (SELECT COUNT(*) FROM direct_messages d JOIN members m ON m.id = d.member_id AND m.status = 'active'
              WHERE d.profile_id = ?1 AND d.from_owner = 0 AND d.read_at IS NULL) AS unread,
           (SELECT avatar IS NOT NULL OR photo_key IS NOT NULL FROM profiles WHERE id = ?1) AS picture,
           (SELECT COUNT(*) FROM links WHERE profile_id = ?1 AND kind IN (${GIVING_KINDS})) AS giving`,
      )
      .bind(profileId),
    db
      .prepare(
        `SELECT n.label, m.display_name FROM claims c
         JOIN needs n ON n.id = c.need_id AND n.done_on IS NULL AND n.active = 1
         JOIN members m ON m.id = c.member_id AND m.status = 'active'
         WHERE c.profile_id = ? ORDER BY n.position, n.rowid`,
      )
      .bind(profileId),
  ]);
  const c = (counts?.results[0] ?? {}) as Record<string, number | undefined>;
  return {
    displayName: p.display_name,
    pendingJoins: c.pending ?? 0,
    members: c.members ?? 0,
    openNeeds: c.open ?? 0,
    metNeeds: c.met ?? 0,
    unread: c.unread ?? 0,
    hasPicture: (c.picture ?? 0) === 1,
    givingLinks: c.giving ?? 0,
    claimed: (claimed?.results ?? []).map((r) => ({
      label: String(r.label),
      name: String(r.display_name),
    })),
  };
}

/** How many things on the Team tab are waiting for the owner (for the tab's count). */
export function teamWaiting(d: HomeData): number {
  return d.pendingJoins + d.claimed.length;
}

export function renderHome(opts: {
  slug: string;
  data: HomeData;
  pageUrl: string;
  nav: RawHtml;
}): string {
  const { slug, data } = opts;
  const name = ownerFirstName(data.displayName);
  const todo: RawHtml[] = [];
  if (data.unread > 0) {
    todo.push(
      html`<li><a href="${`/${slug}/messages`}">${data.unread === 1 ? "1 new private message" : `${String(data.unread)} new private messages`}</a><br><span class="meta">From your support team.</span></li>`,
    );
  }
  if (data.pendingJoins > 0) {
    todo.push(
      html`<li><a href="${`/${slug}/team#team`}">${data.pendingJoins === 1 ? "1 person wants" : `${String(data.pendingJoins)} people want`} to join your support team</a><br><span class="meta">Approve only people you're comfortable with.</span></li>`,
    );
  }
  for (const c of data.claimed) {
    todo.push(
      html`<li><a href="${`/${slug}/team#needs-h`}"><strong>${c.name}</strong> is on ${c.label}</a><br><span class="meta">When it's done, tap "Mark met and thank ${c.name}".</span></li>`,
    );
  }
  const steps = firstSteps(data);
  const starting = showFirstSteps(steps);
  if (data.openNeeds === 0 && !starting) {
    todo.push(
      html`<li><a href="${`/${slug}/edit`}">Your page has no open needs</a><br><span class="meta">Add what would help right now.</span></li>`,
    );
  }

  return page(
    "Home",
    html`<h1>Hi ${name}</h1>
${starting ? renderFirstSteps(slug, steps) : null}
<section aria-labelledby="todo-h">
<h2 id="todo-h">Waiting for you</h2>
${todo.length === 0 ? html`<p>Nothing right now.</p>` : html`<ul class="todo">${todo}</ul>`}
</section>
<section aria-labelledby="glance-h">
<h2 id="glance-h">At a glance</h2>
<dl class="stats">
<div><dt>Open needs</dt><dd>${String(data.openNeeds)}</dd></div>
<div><dt>Met</dt><dd>${String(data.metNeeds)}</dd></div>
<div><dt>Team</dt><dd>${String(data.members)}</dd></div>
</dl>
</section>
${installBox()}
<section aria-labelledby="page-h">
<h2 id="page-h">Your page</h2>
<p><a href="${`/${slug}`}">${opts.pageUrl.replace(/^https?:\/\//, "")}</a></p>
<ul class="members">
<li><a href="${`/${slug}/card`}">Print QR cards</a></li>
<li><a href="${`/${slug}/edit`}">Update your needs</a></li>
<li><a href="${`/${slug}/about`}">Edit your intro and links</a></li>
<li><a href="${`/${slug}/data`}">Your data: download or delete your page</a></li>
<li><a href="/privacy">Privacy: what's stored and who sees it</a></li>
</ul>
</section>
<form method="post" action="${`/${slug}/signout`}"><button type="submit">Sign out</button> <button type="submit" name="all" value="1">Sign out on all devices</button></form>`,
    opts.nav,
  );
}

function renderFirstSteps(slug: string, steps: readonly FirstStep[]): RawHtml {
  const required = steps.filter((s) => !s.optional);
  const done = required.filter((s) => s.done).length;
  return html`<section aria-labelledby="start-h" class="box" id="getting-started">
<h2 id="start-h">Getting started</h2>
<p>${String(done)} of ${String(required.length)} done. This list goes away once the first three are done.</p>
<ol class="steps">${steps.map(
    (s) =>
      html`<li><strong>${s.done ? "Done" : s.optional ? "Optional" : "To do"}:</strong> ${
        s.done
          ? html`${s.label}<span aria-hidden="true"> ✓</span>`
          : html`<a href="${`/${slug}/${s.path}`}">${s.label}</a>`
      }<br><span class="meta">${s.hint}</span></li>`,
  )}</ol>
</section>`;
}
