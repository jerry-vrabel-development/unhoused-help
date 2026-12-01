/**
 * The Worker. PR 1 only answers /health and returns a plain 404 elsewhere;
 * profile pages, the QR card and the editor arrive in later PRs.
 */

/** Headers every response carries. No scripts are served, so the CSP is strict. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
};

function respond(body: string, status: number, contentType: string): Response {
  return new Response(body, {
    status,
    headers: { ...SECURITY_HEADERS, "Content-Type": contentType },
  });
}

const NOT_FOUND_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found</title></head>
<body><main><h1>Page not found</h1><p>Check the link on the card and try again.</p></main></body>
</html>`;

function route(request: Request): Response {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return respond("Method not allowed", 405, "text/plain; charset=utf-8");
  }
  if (url.pathname === "/health") {
    return respond("ok", 200, "text/plain; charset=utf-8");
  }
  return respond(NOT_FOUND_HTML, 404, "text/html; charset=utf-8");
}

export function handle(request: Request): Promise<Response> {
  return Promise.resolve(route(request));
}

export default {
  fetch: handle,
} satisfies ExportedHandler;
