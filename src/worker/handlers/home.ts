/** The owner's Home tab. */

import { type ProfileOwner } from "../auth.js";
import { loadHome, renderHome, teamWaiting } from "../home.js";
import { ownerNav } from "../nav.js";
import { publicUrl } from "../urls.js";
import { type Env, respond, HTML, notFound } from "../http.js";

/** The owner's Home tab: what's waiting, the page at a glance, links to the page and its QR cards, and
 * the getting-started list while a new page is being set up. */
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
