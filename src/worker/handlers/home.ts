/** The owner's Home tab. */

import { type ProfileOwner } from "../auth.js";
import { loadHome, renderHome, teamWaiting } from "../home.js";
import { ownerNav } from "../nav.js";
import { publicUrl } from "../urls.js";
import { type Env, respond, HTML, notFound } from "../http.js";

export async function handleHome(env: Env, url: URL, owner: ProfileOwner): Promise<Response> {
  const data = await loadHome(env.DB, owner.id);
  if (data === null) return notFound();
  return respond(
    renderHome({
      slug: owner.slug,
      data,
      pageUrl: publicUrl(url, owner.slug),
      nav: ownerNav(owner.slug, "home", teamWaiting(data), data.unread),
    }),
    200,
    HTML,
  );
}
