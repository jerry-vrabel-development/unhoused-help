/** Private messages between the owner and each member. */

import { type ProfileOwner } from "../auth.js";
import { DEFAULT_TIME_ZONE } from "../../core/editor.js";
import { type Viewer } from "../thread.js";
import { ownerFirstName } from "../../core/thread.js";
import {
  type DmDraft,
  conversationMember,
  deleteDirect,
  loadInbox,
  openConversation,
  renderConversation,
  renderInbox,
  sendDirect,
  unreadFor,
} from "../dm.js";
import { memberNav } from "../nav.js";
import { type Env, noticeFor, respond, HTML, redirect } from "../http.js";
import { ownerTabs } from "../handlers/shared.js";

export const DM_NOTICES: Readonly<Record<string, string>> = {
  sent: "Sent.",
  deleted: "Deleted.",
};

/**
 * Private messages. The owner gets an inbox and one conversation per member
 * (?with=<member id>); a member gets their one conversation with the owner.
 */
export async function handleMessages(
  request: Request,
  env: Env,
  url: URL,
  owner: ProfileOwner,
  viewer: Viewer,
  now: number,
): Promise<Response> {
  const row = await env.DB.prepare("SELECT display_name FROM profiles WHERE id = ?")
    .bind(owner.id)
    .first<{ display_name: string }>();
  const ownerName = ownerFirstName(row?.display_name ?? owner.slug);
  const withId = url.searchParams.get("with");

  if (viewer.kind === "owner" && withId === null) {
    if (request.method === "POST") return redirect(`/${owner.slug}/messages`);
    return respond(
      renderInbox({
        slug: owner.slug,
        inbox: await loadInbox(env.DB, owner.id),
        timeZone: DEFAULT_TIME_ZONE,
        nav: await ownerTabs(env, owner.id, owner.slug, "messages"),
      }),
      200,
      HTML,
    );
  }

  // Whose conversation: the owner picks a member; a member only ever has their own.
  const member =
    viewer.kind === "owner"
      ? await conversationMember(env.DB, owner.id, withId ?? "")
      : { id: viewer.id, name: viewer.name };
  if (member === null) return redirect(`/${owner.slug}/messages`);
  const isOwner = viewer.kind === "owner";
  const here = isOwner ? `/${owner.slug}/messages?with=${member.id}` : `/${owner.slug}/messages`;
  const sep = isOwner ? "&" : "?";

  const show = async (draft: DmDraft | undefined, notice: string | null, status: number) => {
    // Opening the conversation marks it read, so the tab count is worked out after.
    const messages = await openConversation(env.DB, owner.id, member.id, isOwner, now);
    const nav = isOwner
      ? await ownerTabs(env, owner.id, owner.slug, "messages")
      : memberNav(owner.slug, ownerName, "messages", await unreadFor(env.DB, owner.id, viewer));
    return respond(
      renderConversation({
        slug: owner.slug,
        viewer,
        ownerName,
        member,
        messages,
        timeZone: DEFAULT_TIME_ZONE,
        draft,
        notice,
        nav,
      }),
      status,
      HTML,
    );
  };

  if (request.method !== "POST") {
    return show(undefined, noticeFor(DM_NOTICES, url.searchParams.get("done")), 200);
  }
  const form = await request.formData();
  const opValue = form.get("op");
  const op = typeof opValue === "string" ? opValue : "";
  if (op === "send") {
    const result = await sendDirect({
      db: env.DB,
      profileId: owner.id,
      memberId: member.id,
      fromOwner: isOwner,
      form,
      now,
    });
    if (result.kind === "draft") return show(result.draft, null, result.status);
    return redirect(`${here}${sep}done=sent#dm-h`);
  }
  if (op.startsWith("delete-dm:")) {
    await deleteDirect(env.DB, owner.id, member.id, isOwner, op);
    return redirect(`${here}${sep}done=deleted`);
  }
  return redirect(here);
}
