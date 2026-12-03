import {
  type Link,
  type Need,
  type ProfileView,
  parseLinkRow,
  parseNeedRow,
  parseProfileRow,
} from "../core/profile.js";

/** Load an active profile with its active needs and links, in display order. */
export async function loadProfile(db: D1Database, slug: string): Promise<ProfileView | null> {
  const row = await db
    .prepare(
      `SELECT id, slug, display_name, intro, area, contact_email, work_email, cant_use, avatar, photo_key, photo_alt, photo_width, photo_height, resume_key, updated_at
         FROM profiles WHERE slug = ? AND status = 'active'`,
    )
    .bind(slug)
    .first();
  if (row === null) return null;
  const profile = parseProfileRow(row);
  if (profile === null) return null;

  const [needRows, linkRows] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT id, kind, label, note, updated_on, action_label, action_url, done_on,
                EXISTS (SELECT 1 FROM claims c WHERE c.need_id = needs.id) AS claimed FROM needs
          WHERE profile_id = ? AND active = 1 ORDER BY position, rowid`,
      )
      .bind(profile.id),
    db
      .prepare(`SELECT kind, label, url FROM links WHERE profile_id = ? ORDER BY position, rowid`)
      .bind(profile.id),
  ]);

  const needs = (needRows?.results ?? []).map(parseNeedRow).filter((n): n is Need => n !== null);
  const links = (linkRows?.results ?? []).map(parseLinkRow).filter((l): l is Link => l !== null);
  return { profile, needs, links };
}
