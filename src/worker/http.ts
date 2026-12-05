/** Shared response helpers: headers, status pages, redirects, notices and mail. */

import { renderNotFound } from "./front.js";

export interface Env {
  DB: D1Database;
  /** Cloudflare Email Service. Absent in local dev, where the link is shown on the page instead. */
  EMAIL?: SendEmail;
  /** R2 bucket for profile photos. Absent means photo upload is turned off. */
  PHOTOS?: R2Bucket;
}

/** The address sign-in emails come from (must match allowed_sender_addresses in wrangler.jsonc). */
export const MAIL_FROM = { email: "no-reply@unhoused-help.app", name: "unhoused-help.app" };

/** Headers every response carries. No scripts are served, so the CSP is strict. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self'; manifest-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
};

/**
 * A notice picked by a name from the address (?done=saved). Only the table's own keys
 * count, so names like "constructor" can't reach built-in object properties.
 */
export function noticeFor(
  table: Readonly<Record<string, string>>,
  key: string | null,
): string | null {
  return key !== null && Object.hasOwn(table, key) ? (table[key] ?? null) : null;
}

/** Public pages may be cached briefly, so edits show within about a minute. */
export const PUBLIC_CACHE = "public, max-age=60";

export function respond(
  body: string,
  status: number,
  contentType: string,
  cache = "no-store",
  extra: Record<string, string> = {},
): Response {
  return new Response(body, {
    status,
    headers: { ...SECURITY_HEADERS, "Content-Type": contentType, "Cache-Control": cache, ...extra },
  });
}

export const HTML = "text/html; charset=utf-8";

export function redirect(
  location: string,
  status = 303,
  extra: Record<string, string> = {},
): Response {
  return new Response(null, {
    status,
    headers: { ...SECURITY_HEADERS, Location: location, "Cache-Control": "no-store", ...extra },
  });
}

export const notFound = () => respond(renderNotFound(), 404, "text/html; charset=utf-8");

/** Sends through Cloudflare Email Service, or null where there's no binding. */
export function mailer(env: Env) {
  const binding = env.EMAIL;
  if (binding === undefined) return null;
  return async (email: { to: string; subject: string; text: string }) => {
    await binding.send({ from: MAIL_FROM, to: email.to, subject: email.subject, text: email.text });
  };
}
