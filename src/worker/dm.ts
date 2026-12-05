import { randomToken } from "../core/auth.js";
import { type RawHtml, html } from "../core/html.js";
import {
  type MessageWarning,
  THREAD_LIMITS,
  checkMessage,
  formatWhen,
  linkify,
  messageWarningKey,
} from "../core/thread.js";
import { allow } from "./auth.js";
import { page } from "./layout.js";
import type { Viewer } from "./thread.js";

/**
 * Private messages between the owner and one member. No email: the other
 * person sees an unread count on their Messages tab (and the owner on Home).
 */

export const DM_RATE = { perHour: 30, shown: 200 } as const;
const HOUR = 60 * 60 * 1000;
const MEMBER_ID = /^m-[A-Za-z0-9_-]{16}$/;

export interface Conversation {
  memberId: string;
  name: string;
  lastAt: number | null;
  lastFromOwner: boolean | null;
  lastBody: string | null;
  /** Messages from the member the owner hasn't seen yet. */
  unread: number;
}

/** The owner's inbox: every active member, with conversations that have news first. */
export async function loadInbox(db: D1Database, profileId: string): Promise<Conversation[]> {
  const rows = await db
    .prepare(
      `SELECT m.id, m.display_name,
         (SELECT created_at FROM direct_messages d WHERE d.profile_id = m.profile_id AND d.member_id = m.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_at,
         (SELECT from_owner FROM direct_messages d WHERE d.profile_id = m.profile_id AND d.member_id = m.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_from_owner,
         (SELECT body FROM direct_messages d WHERE d.profile_id = m.profile_id AND d.member_id = m.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_body,
         (SELECT COUNT(*) FROM direct_messages d WHERE d.profile_id = m.profile_id AND d.member_id = m.id AND d.from_owner = 0 AND d.read_at IS NULL) AS unread
       FROM members m WHERE m.profile_id = ? AND m.status = 'active'`,
    )
    .bind(profileId)
    .all<{
      id: string;
      display_name: string;
      last_at: number | null;
      last_from_owner: number | null;
      last_body: string | null;
      unread: number;
    }>();
  return rows.results
    .map((r) => ({
      memberId: r.id,
      name: r.display_name,
      lastAt: r.last_at,
      lastFromOwner: r.last_from_owner === null ? null : r.last_from_owner === 1,
      lastBody: r.last_body,
      unread: r.unread,
    }))
    .sort(
      (a, b) =>
        b.unread - a.unread || (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.name.localeCompare(b.name),
    );
}

/** Unread messages waiting for this viewer (for tabs and Home). */
export async function unreadFor(
  db: D1Database,
  profileId: string,
  viewer: Viewer,
): Promise<number> {
  const row =
    viewer.kind === "owner"
      ? await db
          .prepare(
            `SELECT COUNT(*) AS n FROM direct_messages d JOIN members m ON m.id = d.member_id AND m.status = 'active'
             WHERE d.profile_id = ? AND d.from_owner = 0 AND d.read_at IS NULL`,
          )
          .bind(profileId)
          .first<{ n: number }>()
      : await db
          .prepare(
            "SELECT COUNT(*) AS n FROM direct_messages WHERE profile_id = ? AND member_id = ? AND from_owner = 1 AND read_at IS NULL",
          )
          .bind(profileId, viewer.id)
          .first<{ n: number }>();
  return row?.n ?? 0;
}

export interface DirectMessage {
  id: string;
  fromOwner: boolean;
  body: string;
  createdAt: number;
  readAt: number | null;
}

/** The active member this conversation is with, or null (unknown, pending, gone, or another profile's). */
export async function conversationMember(
  db: D1Database,
  profileId: string,
  memberId: string,
): Promise<{ id: string; name: string } | null> {
  if (!MEMBER_ID.test(memberId)) return null;
  const row = await db
    .prepare(
      "SELECT id, display_name FROM members WHERE id = ? AND profile_id = ? AND status = 'active'",
    )
    .bind(memberId, profileId)
    .first<{ id: string; display_name: string }>();
  return row === null ? null : { id: row.id, name: row.display_name };
}

/** Loads a conversation, oldest first, and marks what the viewer is now seeing as read. */
export async function openConversation(
  db: D1Database,
  profileId: string,
  memberId: string,
  viewerIsOwner: boolean,
  now: number,
): Promise<DirectMessage[]> {
  const rows = await db
    .prepare(
      `SELECT id, from_owner, body, created_at, read_at FROM (
         SELECT id, from_owner, body, created_at, read_at, rowid AS r FROM direct_messages
         WHERE profile_id = ? AND member_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
       ) ORDER BY created_at, r`,
    )
    .bind(profileId, memberId, DM_RATE.shown)
    .all<{
      id: string;
      from_owner: number;
      body: string;
      created_at: number;
      read_at: number | null;
    }>();
  // Messages from the other person are now read.
  await db
    .prepare(
      "UPDATE direct_messages SET read_at = ? WHERE profile_id = ? AND member_id = ? AND from_owner = ? AND read_at IS NULL",
    )
    .bind(now, profileId, memberId, viewerIsOwner ? 0 : 1)
    .run();
  return rows.results.map((r) => ({
    id: r.id,
    fromOwner: r.from_owner === 1,
    body: r.body,
    createdAt: r.created_at,
    readAt: r.read_at,
  }));
}

export interface DmDraft {
  body: string;
  error?: string;
  warnings?: MessageWarning[];
}

export type SendResult = { kind: "sent" } | { kind: "draft"; draft: DmDraft; status: number };

/**
 * Sends a private message. Same checks as the team thread: errors send it back to fix, and a phone
 * number, address, time or routine sends it back with a warning until "Send anyway" confirms
 * exactly those warnings. Rate-limited per person.
 */
export async function sendDirect(opts: {
  db: D1Database;
  profileId: string;
  memberId: string;
  fromOwner: boolean;
  form: FormData;
  now: number;
}): Promise<SendResult> {
  const str = (k: string) => {
    const v = opts.form.get(k);
    return typeof v === "string" ? v : "";
  };
  const draft: DmDraft = { body: str("body") };
  const checked = checkMessage(draft.body);
  if (!checked.ok) return { kind: "draft", draft: { ...draft, error: checked.error }, status: 400 };
  if (checked.warnings.length > 0 && messageWarningKey(checked.warnings) !== str("confirm")) {
    return { kind: "draft", draft: { ...draft, warnings: checked.warnings }, status: 400 };
  }
  const who = opts.fromOwner ? "owner" : opts.memberId;
  if (!(await allow(opts.db, `dm:${opts.profileId}:${who}`, DM_RATE.perHour, HOUR, opts.now))) {
    return {
      kind: "draft",
      draft: { ...draft, error: "That's a lot of messages in an hour. Please wait a bit." },
      status: 429,
    };
  }
  await opts.db
    .prepare(
      "INSERT INTO direct_messages (id, profile_id, member_id, from_owner, body, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(
      `d-${randomToken().slice(0, 16)}`,
      opts.profileId,
      opts.memberId,
      opts.fromOwner ? 1 : 0,
      checked.body,
      opts.now,
    )
    .run();
  return { kind: "sent" };
}

/** Either person can delete a message they sent. */
export async function deleteDirect(
  db: D1Database,
  profileId: string,
  memberId: string,
  fromOwner: boolean,
  op: string,
): Promise<boolean> {
  const m = /^delete-dm:(d-[A-Za-z0-9_-]{16})$/.exec(op);
  if (!m) return false;
  const r = await db
    .prepare(
      "DELETE FROM direct_messages WHERE id = ? AND profile_id = ? AND member_id = ? AND from_owner = ?",
    )
    .bind(m[1], profileId, memberId, fromOwner ? 1 : 0)
    .run();
  return r.meta.changes > 0;
}

/** Leaving or removal deletes the private conversation. */
export function forgetConversation(db: D1Database, memberId: string): D1PreparedStatement {
  return db.prepare("DELETE FROM direct_messages WHERE member_id = ?").bind(memberId);
}

/* ---------- Pages ---------- */

function preview(body: string): string {
  const one = body.replace(/\s+/g, " ").trim();
  return one.length > 80 ? `${one.slice(0, 79)}…` : one;
}

export function renderInbox(opts: {
  slug: string;
  inbox: readonly Conversation[];
  timeZone: string;
  nav: RawHtml;
}): string {
  return page(
    "Messages",
    html`<h1>Messages</h1>
<p class="meta">Private conversations with each person on your support team. Only you and that person can see them. For everyone at once, use the <a href="${`/${opts.slug}/team`}">team thread</a>.</p>
${
  opts.inbox.length === 0
    ? html`<p>Nobody on your team yet. When you approve someone, you can message them here.</p>`
    : html`<ul class="todo">${opts.inbox.map(
        (c) =>
          html`<li><a href="${`/${opts.slug}/messages?with=${c.memberId}`}"><strong>${c.name}</strong>${
            c.unread > 0 ? html` · ${String(c.unread)} new` : null
          }</a><br><span class="meta">${
            c.lastAt === null
              ? "No messages yet"
              : html`${c.lastFromOwner === true ? "You: " : null}${preview(c.lastBody ?? "")} · ${formatWhen(c.lastAt, opts.timeZone)}`
          }</span></li>`,
      )}</ul>`
}`,
    opts.nav,
  );
}

export function renderConversation(opts: {
  slug: string;
  /** Who is reading. */
  viewer: Viewer;
  ownerName: string;
  member: { id: string; name: string };
  messages: readonly DirectMessage[];
  timeZone: string;
  draft?: DmDraft | undefined;
  notice?: string | null;
  nav: RawHtml;
}): string {
  const { viewer, member } = opts;
  const isOwner = viewer.kind === "owner";
  const other = isOwner ? member.name : opts.ownerName;
  const action = isOwner ? `/${opts.slug}/messages?with=${member.id}` : `/${opts.slug}/messages`;
  const draft = opts.draft;
  const warnings = draft?.warnings ?? [];
  const mine = (d: DirectMessage) => d.fromOwner === isOwner;
  return page(
    `Messages with ${other}`,
    html`<h1>Messages with ${other}</h1>
${isOwner ? html`<p><a href="${`/${opts.slug}/messages`}">All conversations</a></p>` : null}
<p class="meta">Private: only you and ${other} can see this.${
      isOwner ? null : ` If you leave the team, this conversation is deleted.`
    }</p>
${opts.notice === null || opts.notice === undefined ? null : html`<p class="notice" role="status">${opts.notice}</p>`}
${
  opts.messages.length === 0
    ? html`<p class="meta">No messages yet.</p>`
    : html`<ol class="posts">${opts.messages.map(
        (d) => html`<li class="post">
<p class="meta"><strong>${mine(d) ? "You" : other}</strong> · <time datetime="${new Date(d.createdAt).toISOString()}">${formatWhen(d.createdAt, opts.timeZone)}</time>${
          mine(d) && d.readAt !== null ? " · Seen" : null
        }</p>
<p class="body">${linkify(d.body)}</p>
${
  mine(d)
    ? html`<form method="post" action="${action}" class="inline-end"><button type="submit" name="op" value="${`delete-dm:${d.id}`}" aria-label="${`Delete your message from ${formatWhen(d.createdAt, opts.timeZone)}`}">Delete</button></form>`
    : null
}
</li>`,
      )}</ol>`
}
<section aria-labelledby="dm-h" class="box">
<h2 id="dm-h">Write to ${other}</h2>
${draft?.error === undefined ? null : html`<p class="notice" role="alert" id="dm-msg"><strong>Fix: </strong>${draft.error}</p>`}
${
  warnings.length > 0
    ? html`<div class="notice" role="alert" id="dm-msg"><h3>Check before sending</h3>
<ul>${warnings.map((w) => html`<li>${w.message}</li>`)}</ul>
<p>Only ${other} will see it. Send it if you're comfortable with that.</p></div>`
    : null
}
<form method="post" action="${action}">
<div class="field"><label for="dm-body">Message</label>
<textarea id="dm-body" name="body" rows="4" maxlength="${String(THREAD_LIMITS.body)}" required${
      draft?.error !== undefined || warnings.length > 0 ? html` aria-describedby="dm-msg"` : null
    }${draft?.error === undefined ? null : html` aria-invalid="true"`}>${draft?.body ?? ""}</textarea></div>
${warnings.length > 0 ? html`<input type="hidden" name="confirm" value="${messageWarningKey(warnings)}">` : null}
<button type="submit" name="op" value="send" class="primary">${warnings.length > 0 ? "Send anyway" : "Send"}</button>
</form>
</section>`,
    opts.nav,
  );
}
