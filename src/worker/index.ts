import { validateSlug } from "../core/slug.js";
import { renderProfilePage } from "./render.js";
import { loadProfile } from "./store.js";

export interface Env {
  DB: D1Database;
}

/** Headers every response carries. No scripts are served, so the CSP is strict. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
};

/** Public pages may be cached briefly, so edits show within about a minute. */
const PUBLIC_CACHE = "public, max-age=60";

function respond(body: string, status: number, contentType: string, cache = "no-store"): Response {
  return new Response(body, {
    status,
    headers: { ...SECURITY_HEADERS, "Content-Type": contentType, "Cache-Control": cache },
  });
}

const NOT_FOUND_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found</title></head>
<body><main><h1>Page not found</h1><p>Check the link on the card and try again.</p></main></body>
</html>`;

const notFound = () => respond(NOT_FOUND_HTML, 404, "text/html; charset=utf-8");

/** The site root: for anyone who trims the link on a card down to the domain. */
const HOME_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>unhoused-help.app</title>
<meta name="description" content="One link that tells people exactly how to help someone who is unhoused.">
<style>body{margin:0;font:1.0625rem/1.5 system-ui,sans-serif}main{max-width:36rem;margin:0 auto;padding:1.25rem 1rem}h1{font-size:1.5rem}</style></head>
<body><main>
<h1>unhoused-help.app</h1>
<p>Each page here belongs to one person who is unhoused. It lists what actually helps them right now, most needed first, with a way to act on each item.</p>
<p>If someone gave you a card, the full address is on it, like <strong>unhoused-help.app/name</strong>.</p>
<p>No location is ever shown beyond a neighborhood, and pages have no tracking.</p>
</main></body>
</html>`;

/** '/jerry' or '/jerry/' → 'jerry'. Anything deeper isn't a profile page (yet). */
function profileSlug(pathname: string): string | null {
  const m = /^\/([^/]+)\/?$/.exec(pathname);
  if (!m?.[1]) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  const result = validateSlug(decoded);
  return result.ok ? result.slug : null;
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return respond("Method not allowed", 405, "text/plain; charset=utf-8");
  }
  if (url.pathname === "/") {
    return respond(HOME_HTML, 200, "text/html; charset=utf-8", PUBLIC_CACHE);
  }
  if (url.pathname === "/health") {
    return respond("ok", 200, "text/plain; charset=utf-8");
  }
  const slug = profileSlug(url.pathname);
  if (slug === null) return notFound();
  // Phones often capitalize a typed URL. '/Jerry' and '/jerry/' redirect to the one real address.
  if (url.pathname !== `/${slug}`) {
    return new Response(null, {
      status: 301,
      headers: { ...SECURITY_HEADERS, Location: `/${slug}`, "Cache-Control": PUBLIC_CACHE },
    });
  }

  const view = await loadProfile(env.DB, slug);
  if (view === null) return notFound();
  return respond(
    renderProfilePage(view, `${url.origin}/${slug}`),
    200,
    "text/html; charset=utf-8",
    PUBLIC_CACHE,
  );
}

export default {
  fetch: handle,
} satisfies ExportedHandler<Env>;
