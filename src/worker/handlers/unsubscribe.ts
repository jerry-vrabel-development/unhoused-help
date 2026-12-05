/** The stop-these-emails link in update emails. */

import { html } from "../../core/html.js";
import { isTokenShaped } from "../../core/auth.js";
import { loadOwner, sameOrigin } from "../auth.js";
import { ownerFirstName } from "../../core/thread.js";
import { page } from "../layout.js";
import { type Env, respond, HTML, notFound } from "../http.js";

/**
 * The "stop these emails" link in update emails. GET only shows a button: email
 * scanners open links, and that must never unsubscribe anyone. POST turns off
 * update emails for the member whose token it is, and nothing else.
 */
export async function handleUnsubscribe(
  request: Request,
  env: Env,
  url: URL,
  slug: string,
): Promise<Response> {
  const owner = await loadOwner(env.DB, slug);
  if (owner === null) return notFound();
  const row = await env.DB.prepare("SELECT display_name FROM profiles WHERE id = ?")
    .bind(owner.id)
    .first<{ display_name: string }>();
  const name = ownerFirstName(row?.display_name ?? slug);
  const token = url.searchParams.get("t") ?? "";
  const valid = isTokenShaped(token);
  const back = html`<p><a href="${`/${slug}`}">Go to ${name}'s page</a></p>`;
  if (request.method !== "POST") {
    return respond(
      page(
        "Stop update emails",
        valid
          ? html`<h1>Stop update emails from ${name}?</h1>
<p>You'll stay on the support team, and updates will still show on the team page. You can turn emails back on there anytime.</p>
<form method="post" action="${`/${slug}/unsubscribe?t=${token}`}"><button type="submit" class="primary">Stop update emails</button></form>
${back}`
          : html`<h1>This link doesn't work</h1><p>It may be incomplete. Sign in on the team page to change your email settings.</p>${back}`,
      ),
      valid ? 200 : 400,
      HTML,
    );
  }
  if (!sameOrigin(request)) return respond("Forbidden", 403, "text/plain; charset=utf-8");
  const r = valid
    ? await env.DB.prepare(
        "UPDATE members SET email_updates = 0 WHERE profile_id = ? AND unsub_token = ? AND status = 'active'",
      )
        .bind(owner.id, token)
        .run()
    : null;
  const done = r !== null && r.meta.changes > 0;
  return respond(
    page(
      "Stop update emails",
      done
        ? html`<h1>Done</h1><p class="notice" role="status">You won't get update emails from ${name} anymore. You're still on the team, and you can turn them back on from the team page.</p>${back}`
        : html`<h1>This link doesn't work</h1><p>It may be old, or you may have left the team. Sign in on the team page to change your email settings.</p>${back}`,
    ),
    done ? 200 : 400,
    HTML,
  );
}
