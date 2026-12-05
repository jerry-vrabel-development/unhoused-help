/** The shared Local help directory. */

import { getSession, loadOwner } from "../auth.js";
import { loadViewer } from "../thread.js";
import { ownerFirstName } from "../../core/thread.js";
import { loadResources, renderResources } from "../resources.js";
import { unreadFor } from "../dm.js";
import { memberNav } from "../nav.js";
import { loadProfile } from "../store.js";
import { type Env, PUBLIC_CACHE, respond, HTML, notFound } from "../http.js";
import { ownerTabs } from "../handlers/shared.js";

/**
 * The shared directory, reached from any profile. Signed in, it shows that
 * person's tabs and isn't cached; signed out, it's a public page.
 */
export async function handleResources(
  request: Request,
  env: Env,
  slug: string,
  now: number,
): Promise<Response> {
  const owner = await loadOwner(env.DB, slug);
  const view = await loadProfile(env.DB, slug);
  if (owner === null || view === null) return notFound();
  const session = await getSession(env.DB, request, owner.id, now);
  let nav = null;
  if (session !== null) {
    const viewer = await loadViewer(env.DB, owner.id, session.memberId);
    if (viewer?.kind === "owner") nav = await ownerTabs(env, owner.id, owner.slug, "resources");
    else if (viewer !== null) {
      nav = memberNav(
        owner.slug,
        ownerFirstName(view.profile.displayName),
        "resources",
        await unreadFor(env.DB, owner.id, viewer),
      );
    }
  }
  return respond(
    renderResources({
      slug: owner.slug,
      displayName: view.profile.displayName,
      resources: await loadResources(env.DB),
      nav,
    }),
    200,
    HTML,
    nav === null ? PUBLIC_CACHE : "no-store",
  );
}
