/** Your data: download everything, or delete the page. */

import { clearedSessionCookie } from "../../core/auth.js";
import { type ProfileOwner } from "../auth.js";
import { DELETED_HTML, deleteProfile, exportData, renderYourData } from "../yourdata.js";
import { type Env, respond, HTML, redirect, SECURITY_HEADERS } from "../http.js";
import { ownerTabs } from "../handlers/shared.js";

/** Your data (/data): download everything, or delete the page. Owner only. */
export async function handleYourData(
  request: Request,
  env: Env,
  owner: ProfileOwner,
  now: number,
): Promise<Response> {
  const nav = await ownerTabs(env, owner.id, owner.slug, "home");
  if (request.method !== "POST") {
    return respond(renderYourData({ slug: owner.slug, nav, error: null }), 200, HTML);
  }
  const form = await request.formData();
  const op = form.get("op");
  if (op === "download") {
    const data = await exportData(env.DB, owner.id, now);
    const day = new Date(now).toISOString().slice(0, 10);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="unhoused-help-${owner.slug}-${day}.json"`,
        "Cache-Control": "no-store",
      },
    });
  }
  if (op === "delete") {
    const typed = form.get("confirm");
    if (typeof typed !== "string" || typed.trim().toLowerCase() !== owner.slug) {
      return respond(
        renderYourData({
          slug: owner.slug,
          nav,
          error: `That didn't match. Type ${owner.slug} exactly to delete your page.`,
        }),
        400,
        HTML,
      );
    }
    await deleteProfile(env.DB, env.PHOTOS, owner.id);
    return respond(DELETED_HTML, 200, HTML, "no-store", {
      "Set-Cookie": clearedSessionCookie(),
    });
  }
  return redirect(`/${owner.slug}/data`);
}
