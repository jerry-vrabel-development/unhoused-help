/** Asking to join a page's support team. */

import { html } from "../../core/html.js";
import { clientIp, sameOrigin } from "../auth.js";
import { renderJoinPage, requestToJoin } from "../team.js";
import { page } from "../layout.js";
import { publicUrl } from "../urls.js";
import { type Env, respond, HTML, notFound, mailer } from "../http.js";

/**
 * /join: the form to ask to join a page's support team. The owner is emailed; the person asking
 * never is, so the form can't be used to send mail to someone else.
 */
export async function handleJoin(
  request: Request,
  env: Env,
  url: URL,
  slug: string,
  now: number,
): Promise<Response> {
  const profile = await env.DB.prepare(
    "SELECT id, slug, display_name, contact_email FROM profiles WHERE slug = ? AND status = 'active'",
  )
    .bind(slug)
    .first<{ id: string; slug: string; display_name: string; contact_email: string }>();
  if (profile === null) return notFound();
  const base = { slug: profile.slug, displayName: profile.display_name };
  if (request.method !== "POST") return respond(renderJoinPage(base), 200, HTML);
  if (!sameOrigin(request)) return respond("Forbidden", 403, "text/plain; charset=utf-8");

  const form = await request.formData();
  const result = await requestToJoin({
    db: env.DB,
    profile: {
      id: profile.id,
      displayName: profile.display_name,
      contactEmail: profile.contact_email,
    },
    form,
    ip: clientIp(request),
    reviewUrl: `${publicUrl(url, profile.slug)}/team#team`,
    send: mailer(env),
    now,
  });
  if (result.kind === "done") return respond(renderJoinPage({ ...base, done: true }), 200, HTML);
  if (result.kind === "limited") {
    return respond(
      page(
        "Join the support team",
        html`<h1>Too many requests</h1><p>Please wait a while and try again.</p><p><a href="${`/${profile.slug}`}">Back to the page</a></p>`,
      ),
      429,
      HTML,
    );
  }
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  return respond(
    renderJoinPage({
      ...base,
      values: { name: str("name"), email: str("email"), helpNote: str("help") },
      errors: result.errors,
    }),
    400,
    HTML,
  );
}
