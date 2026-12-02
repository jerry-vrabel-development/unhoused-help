/** Words that can never be a profile slug, because they are (or may become) routes. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "about",
  "admin",
  "api",
  "app",
  "assets",
  "card",
  "edit",
  "health",
  "help",
  "invite",
  "invites",
  "login",
  "logout",
  "new",
  "privacy",
  "qr",
  "robots.txt",
  "settings",
  "signup",
  "start",
  "static",
  "terms",
]);

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/;

export type SlugResult = { ok: true; slug: string } | { ok: false; reason: string };

/**
 * A slug is the short part of the URL: unhoused-help.app/<slug>.
 * Lowercase letters, digits and single hyphens; 2–30 characters; no leading or
 * trailing hyphen; not a reserved route.
 */
export function validateSlug(input: unknown): SlugResult {
  if (typeof input !== "string") return { ok: false, reason: "Slug must be text." };
  const slug = input.trim().toLowerCase();
  if (slug.length < 2 || slug.length > 30) {
    return { ok: false, reason: "Use 2 to 30 characters." };
  }
  if (!SLUG_PATTERN.test(slug) || slug.includes("--")) {
    return {
      ok: false,
      reason: "Use only letters, numbers and single hyphens, not at the start or end.",
    };
  }
  if (RESERVED_SLUGS.has(slug)) return { ok: false, reason: "That name is reserved." };
  return { ok: true, slug };
}
