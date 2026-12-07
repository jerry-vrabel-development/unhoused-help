import { type RawHtml, html } from "../core/html.js";
import { page, titled } from "./layout.js";

/**
 * "Your data" for a page owner, at /:slug/data: download everything on the page and
 * its team as one JSON file, or delete the page and all of it for good.
 */

type Row = Record<string, unknown>;

const all = async (db: D1Database, sql: string, id: string): Promise<Row[]> =>
  (await db.prepare(sql).bind(id).all<Row>()).results;

/** Everything stored for this page, readable by a person. Secrets (token hashes) are left out. */
export async function exportData(
  db: D1Database,
  profileId: string,
  now: number,
): Promise<Record<string, unknown>> {
  const profile = await db
    .prepare(
      "SELECT slug, display_name, intro, area, contact_email, owner_email, work_email, cant_use, avatar, photo_alt, created_at, updated_at FROM profiles WHERE id = ?",
    )
    .bind(profileId)
    .first<Row>();
  return {
    exported_at: new Date(now).toISOString(),
    about:
      "Everything unhoused-help.app stores for this page and its support team. The photo and résumé files themselves aren't included; the photo's description is.",
    profile,
    needs: await all(
      db,
      "SELECT kind, label, note, position, active, updated_on, done_on, action_label, action_url FROM needs WHERE profile_id = ? ORDER BY position",
      profileId,
    ),
    links: await all(
      db,
      "SELECT kind, label, url, position FROM links WHERE profile_id = ? ORDER BY position",
      profileId,
    ),
    team: await all(
      db,
      "SELECT id, display_name, email, status, help_note, email_updates, created_at, decided_at FROM members WHERE profile_id = ? ORDER BY created_at",
      profileId,
    ),
    team_messages: await all(
      db,
      "SELECT m.created_at, m.kind, COALESCE(mb.display_name, CASE WHEN m.member_id IS NULL THEN 'Page owner' ELSE 'Former member' END) AS author, m.body FROM messages m LEFT JOIN members mb ON mb.id = m.member_id WHERE m.profile_id = ? ORDER BY m.created_at",
      profileId,
    ),
    private_messages: await all(
      db,
      "SELECT d.created_at, d.member_id, mb.display_name AS member, CASE WHEN d.from_owner = 1 THEN 'you' ELSE 'member' END AS sent_by, d.body, d.read_at FROM direct_messages d LEFT JOIN members mb ON mb.id = d.member_id WHERE d.profile_id = ? ORDER BY d.created_at",
      profileId,
    ),
    thank_you_cards: await all(
      db,
      "SELECT created_at, helper_name, need_label, note, card_key, rarity, opened_at FROM thanks WHERE profile_id = ? ORDER BY created_at",
      profileId,
    ),
    claims: await all(
      db,
      "SELECT c.created_at, n.label AS need, mb.display_name AS member FROM claims c LEFT JOIN needs n ON n.id = c.need_id LEFT JOIN members mb ON mb.id = c.member_id WHERE c.profile_id = ? ORDER BY c.created_at",
      profileId,
    ),
  };
}

/**
 * Deletes the page and everything tied to it, in one batch, then the photo file. Children
 * are deleted explicitly (not left to ON DELETE CASCADE), so nothing depends on whether
 * foreign keys are switched on.
 */
export async function deleteProfile(
  db: D1Database,
  photos: R2Bucket | undefined,
  profileId: string,
): Promise<void> {
  const photo = await db
    .prepare("SELECT photo_key, resume_key FROM profiles WHERE id = ?")
    .bind(profileId)
    .first<{ photo_key: string | null; resume_key: string | null }>();
  const tables = [
    "member_badges",
    "claims",
    "thanks",
    "direct_messages",
    "messages",
    "sessions",
    "login_tokens",
    "members",
    "links",
    "needs",
  ];
  await db.batch([
    ...tables.map((t) => db.prepare(`DELETE FROM ${t} WHERE profile_id = ?`).bind(profileId)),
    db.prepare("DELETE FROM profiles WHERE id = ?").bind(profileId),
  ]);
  if (photo?.photo_key != null && photos !== undefined) await photos.delete(photo.photo_key);
  if (photo?.resume_key != null && photos !== undefined) await photos.delete(photo.resume_key);
}

export function renderYourData(opts: { slug: string; nav: RawHtml; error: string | null }): string {
  const { slug } = opts;
  return page(
    titled("Your data", opts.error !== null),
    html`<h1>Your data</h1>
<p>Everything about your page and your support team, and how to take it with you or remove it. <a href="/privacy">Read what's stored and who can see it</a>.</p>
<section aria-labelledby="download-h" class="box">
<h2 id="download-h">Download a copy</h2>
<p>One file with your page, needs, links, team (names and emails), team and private messages, and thank-you cards. It doesn't include your photo file.</p>
<form method="post" action="${`/${slug}/data`}"><button type="submit" name="op" value="download">Download my data</button></form>
</section>
<section aria-labelledby="delete-h" class="box">
<h2 id="delete-h">Delete your page</h2>
<p class="warn"><strong>This can't be undone.</strong> Your page, needs, links, support team, messages, thank-you cards and photo are deleted right away, and everyone is signed out. Your page address stops working.</p>
<p>Download a copy first if you might want any of it.</p>
${opts.error === null ? null : html`<p class="notice" role="alert" id="delete-error">${opts.error}</p>`}
<form method="post" action="${`/${slug}/data`}">
<label for="confirm-slug">To confirm, type your page's name: <strong>${slug}</strong></label>
<input type="text" id="confirm-slug" name="confirm" autocomplete="off" autocapitalize="none" spellcheck="false" required${opts.error === null ? null : html` aria-describedby="delete-error"`}>
<button type="submit" name="op" value="delete">Delete my page and everything in it</button>
</form>
</section>`,
    opts.nav,
  );
}

export const DELETED_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page deleted</title></head>
<body><main style="max-width:36rem;margin:0 auto;padding:1.25rem 1rem;font:1.0625rem/1.5 system-ui,sans-serif">
<h1>Your page has been deleted</h1>
<p>Everything on it, and your support team's details and messages, are gone. You've been signed out.</p>
<p><a href="/privacy">Privacy</a> · <a href="/">unhoused-help.app</a></p>
</main></body>
</html>`;
