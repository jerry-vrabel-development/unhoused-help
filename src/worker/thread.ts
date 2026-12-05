import { installBox } from "./install.js";
import { randomToken, sha256Hex } from "../core/auth.js";
import { type RawHtml, html } from "../core/html.js";
import {
  type MessageWarning,
  THREAD_LIMITS,
  checkMessage,
  formatWhen,
  linkify,
  messageWarningKey,
  ownerFirstName,
  updateEmail,
} from "../core/thread.js";
import { allow } from "./auth.js";
import { forgetMemberStatements } from "./claims.js";
import { page } from "./layout.js";

/** The support team page: owner updates, the thread, and who's on the team. */

export const THREAD_RATE = { postsPerHour: 20, updatesPerDay: 10, maxRecipients: 100 } as const;
const HOUR = 60 * 60 * 1000;

export type Viewer =
  { kind: "owner" } | { kind: "member"; id: string; name: string; emailUpdates: boolean };

export interface TeamProfile {
  id: string;
  slug: string;
  displayName: string;
}

export interface Post {
  id: string;
  kind: "message" | "update";
  body: string;
  createdAt: number;
  /** null: the owner. */
  memberId: string | null;
  /** null for the owner, and for someone who has left the team. */
  authorName: string | null;
}

export async function loadViewer(
  db: D1Database,
  profileId: string,
  memberId: string | null,
): Promise<Viewer | null> {
  if (memberId === null) return { kind: "owner" };
  const row = await db
    .prepare(
      "SELECT id, display_name, email_updates FROM members WHERE id = ? AND profile_id = ? AND status = 'active'",
    )
    .bind(memberId, profileId)
    .first<{ id: string; display_name: string; email_updates: number }>();
  return row === null
    ? null
    : { kind: "member", id: row.id, name: row.display_name, emailUpdates: row.email_updates === 1 };
}

export async function loadPosts(
  db: D1Database,
  profileId: string,
  kind: "message" | "update",
  limit: number,
): Promise<Post[]> {
  const rows = await db
    .prepare(
      `SELECT p.id, p.kind, p.body, p.created_at, p.member_id, m.display_name
       FROM messages p LEFT JOIN members m ON m.id = p.member_id AND m.status = 'active'
       WHERE p.profile_id = ? AND p.kind = ? ORDER BY p.created_at DESC, p.id LIMIT ?`,
    )
    .bind(profileId, kind, limit)
    .all<{
      id: string;
      kind: string;
      body: string;
      created_at: number;
      member_id: string | null;
      display_name: string | null;
    }>();
  return rows.results.map((r) => ({
    id: r.id,
    kind: r.kind === "update" ? "update" : "message",
    body: r.body,
    createdAt: r.created_at,
    memberId: r.member_id,
    authorName: r.display_name,
  }));
}

export async function loadMemberNames(db: D1Database, profileId: string): Promise<string[]> {
  const rows = await db
    .prepare(
      "SELECT display_name FROM members WHERE profile_id = ? AND status = 'active' ORDER BY display_name COLLATE NOCASE",
    )
    .bind(profileId)
    .all<{ display_name: string }>();
  return rows.results.map((r) => r.display_name);
}

export interface Draft {
  body: string;
  asUpdate: boolean;
  error?: string;
  warnings?: MessageWarning[];
}

function author(post: Post, ownerName: string): RawHtml {
  if (post.memberId === null) return html`<strong>${ownerName}</strong> (page owner)`;
  if (post.authorName === null) return html`<strong>Former member</strong>`;
  return html`<strong>${post.authorName}</strong>`;
}

function canDelete(post: Post, viewer: Viewer): boolean {
  return viewer.kind === "owner" || post.memberId === viewer.id;
}

function postItem(
  post: Post,
  viewer: Viewer,
  opts: { slug: string; ownerName: string; timeZone: string },
): RawHtml {
  const when = formatWhen(post.createdAt, opts.timeZone);
  return html`<li class="post">
<p class="meta">${author(post, opts.ownerName)} · <time datetime="${new Date(post.createdAt).toISOString()}">${when}</time></p>
<p class="body">${linkify(post.body)}</p>
${
  canDelete(post, viewer)
    ? html`<form method="post" action="${`/${opts.slug}/team`}" class="inline-end"><button type="submit" name="op" value="${`delete-post:${post.id}`}" aria-label="${`Delete ${post.kind === "update" ? "update" : "message"} from ${when}`}">Delete</button></form>`
    : null
}
</li>`;
}

export function renderTeamPage(opts: {
  profile: TeamProfile;
  viewer: Viewer;
  updates: readonly Post[];
  messages: readonly Post[];
  memberNames: readonly string[];
  timeZone: string;
  draft?: Draft | undefined;
  notice?: string | null;
  needs?: RawHtml;
  myCards?: RawHtml | null;
  /** A member's sealed (or just-opened) cards, shown first. */
  gifts?: RawHtml | null;
  /** The owner's "Send a thank-you card" box. */
  sendCard?: RawHtml | null;
  /** The owner's member list: approve, decline, remove. */
  manage?: RawHtml | null;
  /** Badges: a member's own, or every helper's for the owner. Nobody else's. */
  badges?: RawHtml | null;
  nav?: RawHtml | null;
}): string {
  const { profile, viewer, draft } = opts;
  const slug = profile.slug;
  const ownerName = ownerFirstName(profile.displayName);
  const action = `/${slug}/team`;
  const itemOpts = { slug, ownerName, timeZone: opts.timeZone };
  const count = opts.memberNames.length;
  const audience =
    count === 0
      ? `Only you so far. Approved members will see everything here.`
      : `Everything here is seen by ${ownerName} and ${String(count)} ${count === 1 ? "member" : "members"}.`;
  const warnings = draft?.warnings ?? [];
  const hasWarnings = warnings.length > 0;

  const form = html`<section aria-labelledby="post-h" class="box">
<h2 id="post-h">${viewer.kind === "owner" ? "Post to the team" : "Post a message"}</h2>
${draft?.error === undefined ? null : html`<p class="notice" role="alert" id="post-msg"><strong>Fix: </strong>${draft.error}</p>`}
${
  hasWarnings
    ? html`<div class="notice" role="alert" id="post-msg"><h3>Check before posting</h3>
<ul>${warnings.map((w) => html`<li>${w.message}</li>`)}</ul>
<p>Everyone on the team will see it (${String(count + 1)} ${count === 0 ? "person" : "people"}, counting ${viewer.kind === "owner" ? "you" : ownerName}). Post it only if you're comfortable with that.</p></div>`
    : null
}
<form method="post" action="${action}">
<div class="field"><label for="post-body">Message</label>
<textarea id="post-body" name="body" rows="4" maxlength="${String(THREAD_LIMITS.body)}" required${draft?.error !== undefined || hasWarnings ? html` aria-describedby="post-msg"` : null}${draft?.error === undefined ? null : html` aria-invalid="true"`}>${draft?.body ?? ""}</textarea></div>
${
  viewer.kind === "owner"
    ? html`<div class="check"><input type="checkbox" id="post-update" name="update" value="1"${draft?.asUpdate === true ? html` checked` : null}><label for="post-update">Post as an update: pin it at the top and email it to the team</label></div>`
    : null
}
${hasWarnings ? html`<input type="hidden" name="confirm" value="${messageWarningKey(warnings)}">` : null}
<button type="submit" name="op" value="post" class="primary">${hasWarnings ? "Post anyway" : "Post"}</button>
</form>
<p class="meta">Members see each other's names, never emails. Links starting with https:// are clickable.</p>
</section>`;

  const updates = html`<section aria-labelledby="updates-h">
<h2 id="updates-h">Updates from ${ownerName}</h2>
${
  opts.updates.length === 0
    ? html`<p class="meta">No updates yet.</p>`
    : html`<ol class="posts">${opts.updates.map((p) => postItem(p, viewer, itemOpts))}</ol>`
}
</section>`;

  const thread = html`<section aria-labelledby="thread-h">
<h2 id="thread-h">Messages, newest first</h2>
${
  opts.messages.length === 0
    ? html`<p class="meta">No messages yet. Say hello, or say what you can cover this week.</p>`
    : html`<ol class="posts">${opts.messages.map((p) => postItem(p, viewer, itemOpts))}</ol>`
}
${opts.messages.length >= THREAD_LIMITS.shown ? html`<p class="meta">Showing the latest ${String(THREAD_LIMITS.shown)} messages.</p>` : null}
</section>`;

  const who = html`<section aria-labelledby="who-h">
<h2 id="who-h">Who's on the team</h2>
<ul class="members"><li>${ownerName} (page owner)</li>${opts.memberNames.map((n) => html`<li>${n}</li>`)}</ul>
${viewer.kind === "owner" ? html`<p><a href="${`/${slug}/edit#team`}">Approve or remove members in the editor</a></p>` : null}
</section>`;

  const settings =
    viewer.kind === "member"
      ? html`<section aria-labelledby="you-h" class="box">
<h2 id="you-h">Your settings</h2>
<p>Update emails from ${ownerName} are <strong>${viewer.emailUpdates ? "on" : "off"}</strong>.</p>
<form method="post" action="${action}"><button type="submit" name="op" value="${viewer.emailUpdates ? "emails-off" : "emails-on"}">${viewer.emailUpdates ? "Turn off update emails" : "Turn on update emails"}</button></form>
<h3>Leave the team</h3>
<p>Leaving deletes your name and email right away. Your past messages stay, shown as "Former member".</p>
<form method="post" action="${action}">
<div class="check"><input type="checkbox" id="leave-sure" name="sure" value="1" required><label for="leave-sure">Yes, delete my details and sign me out</label></div>
<button type="submit" name="op" value="leave">Leave the team</button>
</form>
</section>`
      : null;

  return page(
    "Support team",
    html`<h1>Support team for ${profile.displayName}</h1>
<p class="meta">Signed in as ${viewer.kind === "owner" ? html`${ownerName} (page owner)` : viewer.name}. ${audience}</p>
${opts.notice === null || opts.notice === undefined ? null : html`<p class="notice" role="status">${opts.notice}</p>`}
${opts.gifts ?? null}
${opts.manage ?? null}
${updates}
${opts.needs ?? null}
${opts.sendCard ?? null}
${form}
${thread}
${opts.myCards ?? null}
${opts.badges ?? null}
${who}
${viewer.kind === "member" ? installBox() : null}
${settings}
<p><a href="${`/${slug}`}">Back to the page</a>${viewer.kind === "owner" ? html` · <a href="${`/${slug}/edit`}">Edit the page</a>` : null}</p>
<form method="post" action="${`/${slug}/signout`}"><button type="submit">Sign out</button> <button type="submit" name="all" value="1">Sign out on all devices</button></form>`,
    opts.nav ?? null,
  );
}

type Send = ((email: { to: string; subject: string; text: string }) => Promise<void>) | null;

export type PostResult =
  { kind: "posted"; emailed: number } | { kind: "draft"; draft: Draft; status: number };

/** A new message, or (owner only) an update that is pinned and emailed to the team. */
export async function postMessage(opts: {
  db: D1Database;
  profile: TeamProfile;
  viewer: Viewer;
  form: FormData;
  teamUrl: string;
  send: Send;
  now: number;
}): Promise<PostResult> {
  const { db, profile, viewer, form, now } = opts;
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const asUpdate = viewer.kind === "owner" && form.get("update") === "1";
  const draft: Draft = { body: str("body"), asUpdate };
  const checked = checkMessage(draft.body);
  if (!checked.ok) return { kind: "draft", draft: { ...draft, error: checked.error }, status: 400 };
  if (checked.warnings.length > 0 && messageWarningKey(checked.warnings) !== str("confirm")) {
    return { kind: "draft", draft: { ...draft, warnings: checked.warnings }, status: 400 };
  }

  const who = viewer.kind === "owner" ? "owner" : viewer.id;
  if (!(await allow(db, `post:${profile.id}:${who}`, THREAD_RATE.postsPerHour, HOUR, now))) {
    return {
      kind: "draft",
      draft: { ...draft, error: "That's a lot of posts in an hour. Please wait a bit." },
      status: 429,
    };
  }
  if (
    asUpdate &&
    !(await allow(db, `update:${profile.id}`, THREAD_RATE.updatesPerDay, 24 * HOUR, now))
  ) {
    return {
      kind: "draft",
      draft: {
        ...draft,
        error:
          "That's a lot of updates today. Post it as a message (uncheck the update box), or wait until tomorrow.",
      },
      status: 429,
    };
  }

  await db
    .prepare(
      "INSERT INTO messages (id, profile_id, member_id, kind, body, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(
      `p-${randomToken().slice(0, 16)}`,
      profile.id,
      viewer.kind === "owner" ? null : viewer.id,
      asUpdate ? "update" : "message",
      checked.body,
      now,
    )
    .run();

  let emailed = 0;
  if (asUpdate && opts.send !== null) {
    const rows = await db
      .prepare(
        "SELECT id, email, unsub_token FROM members WHERE profile_id = ? AND status = 'active' AND email_updates = 1 ORDER BY created_at LIMIT ?",
      )
      .bind(profile.id, THREAD_RATE.maxRecipients)
      .all<{ id: string; email: string; unsub_token: string | null }>();
    for (const r of rows.results) {
      let token = r.unsub_token;
      if (token === null) {
        token = randomToken();
        await db.prepare("UPDATE members SET unsub_token = ? WHERE id = ?").bind(token, r.id).run();
      }
      try {
        await opts.send(
          updateEmail({
            to: r.email,
            displayName: profile.displayName,
            body: checked.body,
            teamUrl: opts.teamUrl,
            unsubscribeUrl: `${opts.teamUrl.replace(/\/team$/, "")}/unsubscribe?t=${token}`,
          }),
        );
        emailed++;
      } catch {
        // Never log the address. The update is still on the team page.
        console.error("update email failed to send");
      }
    }
  }
  return { kind: "posted", emailed };
}

/** The owner deletes any post; a member deletes their own. */
export async function deletePost(
  db: D1Database,
  profileId: string,
  viewer: Viewer,
  op: string,
): Promise<boolean> {
  const m = /^delete-post:(p-[A-Za-z0-9_-]{16})$/.exec(op);
  if (!m) return false;
  const r =
    viewer.kind === "owner"
      ? await db
          .prepare("DELETE FROM messages WHERE id = ? AND profile_id = ?")
          .bind(m[1], profileId)
          .run()
      : await db
          .prepare("DELETE FROM messages WHERE id = ? AND profile_id = ? AND member_id = ?")
          .bind(m[1], profileId, viewer.id)
          .run();
  return r.meta.changes > 0;
}

/** Turns a member's update emails on or off. Updates still show on the team page either way. */
export async function setEmailUpdates(
  db: D1Database,
  profileId: string,
  memberId: string,
  on: boolean,
): Promise<void> {
  await db
    .prepare("UPDATE members SET email_updates = ? WHERE id = ? AND profile_id = ?")
    .bind(on ? 1 : 0, memberId, profileId)
    .run();
}

/** Leaving deletes the member's details and sessions, releases their claims, and unlinks their cards. */
export async function leaveTeam(
  db: D1Database,
  profileId: string,
  memberId: string,
): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM members WHERE id = ? AND profile_id = ?").bind(memberId, profileId),
    db.prepare("DELETE FROM sessions WHERE member_id = ?").bind(memberId),
    ...forgetMemberStatements(db, memberId),
  ]);
}

/** Limits how often the owner can (re)send someone's welcome email. */
export async function allowWelcome(
  db: D1Database,
  memberId: string,
  now: number,
): Promise<boolean> {
  return allow(db, `welcome:${await sha256Hex(memberId)}`, 3, 24 * HOUR, now);
}
