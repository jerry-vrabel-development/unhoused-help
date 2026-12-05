/** Which addresses under /<slug>/ exist, and their one canonical spelling. */

import { validateSlug } from "../core/slug.js";

export type Page =
  | "profile"
  | "card"
  | "qr.svg"
  | "signin"
  | "signout"
  | "home"
  | "edit"
  | "about"
  | "join"
  | "team"
  | "thanks"
  | "resources"
  | "messages"
  | "unsubscribe"
  | "photo"
  | "data"
  | "share"
  | "resume.pdf"
  | "manifest.webmanifest"
  | "icon-180.png"
  | "icon-192.png"
  | "icon-512.png";
export type ProfileRoute = { slug: string; page: Page };

export const SUBPAGES: ReadonlySet<string> = new Set([
  "card",
  "qr.svg",
  "signin",
  "signout",
  "home",
  "edit",
  "about",
  "join",
  "team",
  "thanks",
  "resources",
  "messages",
  "unsubscribe",
  "photo",
  "data",
  "share",
  "resume.pdf",
  "manifest.webmanifest",
  "icon-180.png",
  "icon-192.png",
  "icon-512.png",
]);
export const POST_PAGES: ReadonlySet<Page> = new Set([
  "data",
  "messages",
  "unsubscribe",
  "signin",
  "signout",
  "edit",
  "about",
  "join",
  "team",
  "thanks",
]);

/** '/jerry', '/jerry/', '/jerry/card', … Anything else isn't a profile route. */
export function profileRoute(pathname: string): ProfileRoute | null {
  const m = /^\/([^/]+)(?:\/([^/]*))?$/.exec(pathname);
  if (!m?.[1]) return null;
  const sub = (m[2] ?? "").toLowerCase();
  if (sub !== "" && !SUBPAGES.has(sub)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  const result = validateSlug(decoded);
  if (!result.ok) return null;
  return { slug: result.slug, page: sub === "" ? "profile" : (sub as Page) };
}

/** The one real address for a route: lowercase, no trailing slash. Anything else redirects here. */
export function canonicalPath(route: ProfileRoute): string {
  return route.page === "profile" ? `/${route.slug}` : `/${route.slug}/${route.page}`;
}
