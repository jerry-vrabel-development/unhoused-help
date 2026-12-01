import { randomToken, sha256Hex } from "../core/auth.js";
import { type RawHtml, html } from "../core/html.js";
import { TEAM_LIMITS, checkJoin, joinRequestEmail } from "../core/team.js";
import { allow } from "./auth.js";
import { page } from "./layout.js";

export interface Member {
  id: string;
  email: string;
  displayName: string;
  helpNote: string | null;
  status: "pending" | "active";
  createdAt: number;
}

export const JOIN_LIMITS = { perIpPerHour: 5, perEmailPerDay: 3 } as const;
const HOUR = 60 * 60 * 1000;

export async function loadMembers(db: D1Database, profileId: string): Promise<Member[]> {
  const rows = await db
    .prepare(
      "SELECT id, email, display_name, help_note, status, created_at FROM members WHERE profile_id = ? ORDER BY status DESC, created_at",
    )
    .bind(profileId)
    .all<{
      id: string;
      email: string;
      display_name: string;
      help_note: string | null;
      status: string;
      created_at: number;
    }>();
  return rows.results.map((r) => ({
    id: r.id,
    email: r.email,
    displayName: r.display_name,
    helpNote: r.help_note,
    status: r.status === "active" ? "active" : "pending",
    createdAt: r.created_at,
  }));
}

type JoinErrors = { field: "name" | "email" | "help"; message: string }[];

export function renderJoinPage(opts: {
  slug: string;
  displayName: string;
  values?: { name: string; email: string; helpNote: string };
  errors?: JoinErrors;
  done?: boolean;
}): string {
  const { slug, displayName } = opts;
  if (opts.done === true) {
    return page(
      "Thank you",
      html`<h1>Thank you</h1>
<p class="notice" role="status">Your request to join the support team for ${displayName} is in. ${displayName.split(" & ")[0] ?? displayName} reviews every request personally.</p>
<p><a href="${`/${slug}`}">Back to the page</a></p>`,
    );
  }
  const v = opts.values ?? { name: "", email: "", helpNote: "" };
  const errors = opts.errors ?? [];
  const err = (f: "name" | "email" | "help"): RawHtml | null => {
    const e = errors.find((x) => x.field === f);
    return e === undefined
      ? null
      : html`<p class="msg" id="${`join-${f}-msg`}"><span class="error"><strong>Fix: </strong>${e.message}</span></p>`;
  };
  const described = (f: "name" | "email" | "help"): RawHtml | null =>
    errors.some((x) => x.field === f)
      ? html` aria-describedby="${`join-${f}-msg`}" aria-invalid="true"`
      : null;
  return page(
    "Join the support team",
    html`<h1>Join the support team for ${displayName}</h1>
<p>The team is a small group of people who help regularly and coordinate so nothing doubles up.</p>
<ul>
<li>${displayName.split(" & ")[0] ?? displayName} approves every member.</li>
<li>Your email is only seen by them, never by other members or on the page.</li>
<li>You can leave anytime, and your details are deleted.</li>
</ul>
${errors.length > 0 ? html`<p class="notice" role="alert">Please fix the highlighted fields.</p>` : null}
<form method="post" action="${`/${slug}/join`}">
<div class="field"><label for="join-name">Your name (a first name is fine)</label>
<input id="join-name" name="name" value="${v.name}" maxlength="${String(TEAM_LIMITS.name)}" autocomplete="given-name" required${described("name")}>${err("name")}</div>
<div class="field"><label for="join-email">Your email</label>
<input id="join-email" name="email" type="email" value="${v.email}" autocomplete="email" required${described("email")}>${err("email")}</div>
<div class="field"><label for="join-help">How you'd like to help (optional)</label>
<textarea id="join-help" name="help" rows="4" maxlength="${String(TEAM_LIMITS.helpNote)}"${described("help")}>${v.helpNote}</textarea>${err("help")}</div>
<div class="visually-hidden" aria-hidden="true"><label for="join-website">Leave this empty</label><input id="join-website" name="website" tabindex="-1" autocomplete="off"></div>
<button type="submit">Ask to join</button>
</form>
<p><a href="${`/${slug}`}">Back to the page</a></p>`,
  );
}

export type JoinResult =
  { kind: "done" } | { kind: "invalid"; errors: JoinErrors } | { kind: "limited" };

/**
 * Records a join request and tells the owner. Never emails the requester (so
 * the form can't be used to send mail to someone else), and answers the same
 * whether or not the email was already on the team.
 */
export async function requestToJoin(opts: {
  db: D1Database;
  profile: { id: string; displayName: string; contactEmail: string };
  form: FormData;
  ip: string;
  reviewUrl: string;
  send: ((email: { to: string; subject: string; text: string }) => Promise<void>) | null;
  now: number;
}): Promise<JoinResult> {
  const { db, form, now } = opts;
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  // Honeypot: people never see this field; simple bots fill it.
  if (str("website") !== "") return { kind: "done" };

  const checked = checkJoin({ name: str("name"), email: str("email"), helpNote: str("help") });
  if (!checked.ok) return { kind: "invalid", errors: checked.errors };
  const v = checked.value;

  if (
    !(await allow(db, `join-ip:${await sha256Hex(opts.ip)}`, JOIN_LIMITS.perIpPerHour, HOUR, now))
  ) {
    return { kind: "limited" };
  }
  if (
    !(await allow(
      db,
      `join-email:${await sha256Hex(v.email)}`,
      JOIN_LIMITS.perEmailPerDay,
      24 * HOUR,
      now,
    ))
  ) {
    return { kind: "limited" };
  }

  const inserted = await db
    .prepare(
      "INSERT INTO members (id, profile_id, email, display_name, help_note, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?) ON CONFLICT(profile_id, email) DO NOTHING RETURNING id",
    )
    .bind(`m-${randomToken().slice(0, 16)}`, opts.profile.id, v.email, v.name, v.helpNote, now)
    .first<{ id: string }>();
  if (inserted === null) return { kind: "done" }; // already asked or already on the team

  if (opts.send !== null) {
    try {
      await opts.send(
        joinRequestEmail({
          to: opts.profile.contactEmail,
          displayName: opts.profile.displayName,
          requesterName: v.name,
          requesterEmail: v.email,
          helpNote: v.helpNote,
          reviewUrl: opts.reviewUrl,
        }),
      );
    } catch {
      console.error("join request email failed to send");
    }
  }
  return { kind: "done" };
}

/** Owner actions: "approve:<id>", "decline:<id>" (deletes), "remove:<id>" (deletes). */
export async function applyTeamAction(
  db: D1Database,
  profileId: string,
  op: string,
  now: number,
): Promise<boolean> {
  const m = /^(approve|decline|remove):(m-[A-Za-z0-9_-]{16})$/.exec(op);
  if (!m) return false;
  const [, action, id] = m;
  if (action === "approve") {
    const r = await db
      .prepare(
        "UPDATE members SET status = 'active', decided_at = ? WHERE id = ? AND profile_id = ? AND status = 'pending'",
      )
      .bind(now, id, profileId)
      .run();
    return r.meta.changes > 0;
  }
  // Decline and remove both delete: nothing is kept about people who aren't on the team.
  const r = await db
    .prepare(
      `DELETE FROM members WHERE id = ? AND profile_id = ?${action === "decline" ? " AND status = 'pending'" : " AND status = 'active'"}`,
    )
    .bind(id, profileId)
    .run();
  if (r.meta.changes > 0 && action === "remove") {
    await db.prepare("DELETE FROM sessions WHERE member_id = ?").bind(id).run();
  }
  return r.meta.changes > 0;
}

function fmtDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The owner's view of the team, shown at the top of the editor. */
export function renderTeamSection(slug: string, members: readonly Member[]): RawHtml {
  const pending = members.filter((m) => m.status === "pending");
  const active = members.filter((m) => m.status === "active");
  const action = `/${slug}/team`;
  return html`<section aria-labelledby="team-h" id="team">
<h2 id="team-h">Support team</h2>
${
  pending.length === 0
    ? html`<p class="meta">No new requests.</p>`
    : html`<p><strong>${String(pending.length)} ${pending.length === 1 ? "person wants" : "people want"} to join.</strong> Only approve people you're comfortable with.</p>
${pending.map(
  (m) => html`<div class="member">
<p><strong>${m.displayName}</strong> &lt;${m.email}&gt;<br><span class="meta">Asked ${fmtDate(m.createdAt)}</span></p>
${m.helpNote === null ? null : html`<p class="quote">${m.helpNote}</p>`}
<form method="post" action="${action}" class="row">
<button type="submit" name="op" value="${`approve:${m.id}`}" aria-label="${`Approve ${m.displayName}`}">Approve</button>
<button type="submit" name="op" value="${`decline:${m.id}`}" aria-label="${`Decline ${m.displayName}`}">Decline</button>
</form></div>`,
)}`
}
<h3>On the team (${String(active.length)})</h3>
${
  active.length === 0
    ? html`<p class="meta">Nobody yet. Share your page, and people can ask to join from it.</p>`
    : html`<ul class="members">${active.map(
        (m) => html`<li><strong>${m.displayName}</strong> &lt;${m.email}&gt;
<form method="post" action="${action}" class="inline"><button type="submit" name="op" value="${`remove:${m.id}`}" aria-label="${`Remove ${m.displayName} from the team`}">Remove</button></form></li>`,
      )}</ul>`
}
</section>`;
}
