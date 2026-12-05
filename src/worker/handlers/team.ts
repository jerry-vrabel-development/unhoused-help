/** The team page, the owner's member actions, and claim alerts. */

import { html } from "../../core/html.js";
import { applyBadgeAction, loadBadges, renderMyBadges, renderTeamBadges } from "../badges.js";
import { clearedSessionCookie } from "../../core/auth.js";
import { type ProfileOwner, allow } from "../auth.js";
import { DEFAULT_TIME_ZONE, todayIn } from "../../core/editor.js";
import { applyTeamAction, loadMembers, renderTeamSection, sendWelcome } from "../team.js";
import {
  type Draft,
  type TeamProfile,
  type Viewer,
  deletePost,
  leaveTeam,
  loadMemberNames,
  loadPosts,
  postMessage,
  renderTeamPage,
  setEmailUpdates,
} from "../thread.js";
import { THREAD_LIMITS, claimAlertEmail, ownerFirstName } from "../../core/thread.js";
import { unreadFor } from "../dm.js";
import { memberNav } from "../nav.js";
import {
  CLAIM_ALERTS_PER_DAY,
  claimNeed,
  loadActiveMembers,
  loadCardNeeds,
  loadMyCards,
  loadTeamNeeds,
  markMetAndThank,
  openCard,
  releaseNeed,
  renderMyCards,
  renderNeedsSection,
  renderSealedCards,
  renderSendCard,
  sendMemberCard,
} from "../claims.js";
import { page } from "../layout.js";
import { publicUrl } from "../urls.js";
import { type Env, noticeFor, respond, HTML, redirect, mailer } from "../http.js";
import { ownerTabs, roll } from "../handlers/shared.js";

export const TEAM_NOTICES: Readonly<Record<string, string>> = {
  welcomed: "Welcome email sent.",
  carded: "Thank-you card made. It's waiting for them, sealed, on the team page.",
  "not-sent":
    "The welcome email couldn't be sent (or was sent 3 times today). They can still sign in on the team page with their email.",
};

/** Owner-only: approve, decline, remove, and (re)send welcome emails. Then back to the editor. */
export async function handleMemberOp(
  env: Env,
  url: URL,
  owner: ProfileOwner,
  op: string,
  now: number,
): Promise<Response> {
  const result = await applyTeamAction(env.DB, owner.id, op, now);
  if (result.welcome === null) return redirect(`/${owner.slug}/team#team`);
  const profile = await env.DB.prepare("SELECT display_name FROM profiles WHERE id = ?")
    .bind(owner.id)
    .first<{ display_name: string }>();
  const pageUrl = publicUrl(url, owner.slug);
  const ok = await sendWelcome({
    db: env.DB,
    profile: { id: owner.id, displayName: profile?.display_name ?? owner.slug },
    memberId: result.welcome,
    pageAddress: pageUrl.replace(/^https?:\/\//, ""),
    teamUrl: `${pageUrl}/team`,
    send: mailer(env),
    now,
  });
  return redirect(`/${owner.slug}/team?team=${ok ? "welcomed" : "not-sent"}#team`);
}

/** Notices for ?done=… on the team page, after a post, claim, card or email setting. */
export const POST_NOTICES: Readonly<Record<string, string>> = {
  posted: "Posted.",
  deleted: "Deleted.",
  "emails-on": "Update emails are on.",
  "emails-off": "Update emails are off. Updates still show here.",
  claimed: "It's yours. Thank you! Use the thread if you need to coordinate.",
  taken: "Someone else just took that one.",
  limit: "You're already on 5 needs. Release one first.",
  gone: "That need isn't open anymore.",
  released: "Released. It's open again.",
  "card-sent": "Card sent. It's waiting for them, sealed, on the team page.",
  "card-limit": "That's a lot of cards today. Try again tomorrow.",
};

/** Notices for ?badge=… after the owner gives or takes back a badge. */
export const BADGE_NOTICES: Readonly<Record<string, string>> = {
  given: "Badge given. They'll see it on their team page.",
  taken: "Badge taken back.",
  none: "Nothing changed.",
};

/** Emails the owner's help address that someone has a need. Never throws; logs nothing personal. */
export async function alertOwnerOfClaim(
  env: Env,
  url: URL,
  owner: ProfileOwner,
  memberName: string,
  needId: string,
  now: number,
): Promise<void> {
  const send = mailer(env);
  if (send === null) return;
  if (
    !(await allow(
      env.DB,
      `claim-alert:${owner.id}`,
      CLAIM_ALERTS_PER_DAY,
      24 * 60 * 60 * 1000,
      now,
    ))
  ) {
    return;
  }
  const row = await env.DB.prepare(
    "SELECT p.contact_email, n.label FROM profiles p JOIN needs n ON n.profile_id = p.id WHERE p.id = ? AND n.id = ?",
  )
    .bind(owner.id, needId)
    .first<{ contact_email: string; label: string }>();
  if (row === null) return;
  try {
    await send(
      claimAlertEmail({
        to: row.contact_email,
        memberName,
        needLabel: row.label,
        teamUrl: `${publicUrl(url, owner.slug)}/team`,
      }),
    );
  } catch {
    console.error("claim alert email failed to send");
  }
}

/** The team page (GET) and everything posted to it by the owner or a member. */
export async function handleTeam(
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
  const profile: TeamProfile = {
    id: owner.id,
    slug: owner.slug,
    displayName: row?.display_name ?? owner.slug,
  };
  const teamPath = `/${owner.slug}/team`;
  const show = async (
    draft: Draft | undefined,
    notice: string | null,
    status: number,
    extra: { revealedId?: string | null; cardError?: string | null } = {},
  ) => {
    const myCards = viewer.kind === "member" ? await loadMyCards(env.DB, owner.id, viewer.id) : [];
    return respond(
      renderTeamPage({
        profile,
        viewer,
        updates: await loadPosts(env.DB, owner.id, "update", THREAD_LIMITS.updatesShown),
        messages: await loadPosts(env.DB, owner.id, "message", THREAD_LIMITS.shown),
        memberNames: await loadMemberNames(env.DB, owner.id),
        timeZone: DEFAULT_TIME_ZONE,
        draft,
        notice,
        needs: renderNeedsSection(
          owner.slug,
          profile.displayName,
          await loadTeamNeeds(env.DB, owner.id),
          viewer,
        ),
        myCards: viewer.kind === "member" ? renderMyCards(myCards) : null,
        gifts:
          viewer.kind === "member"
            ? renderSealedCards({
                slug: owner.slug,
                ownerName: ownerFirstName(profile.displayName),
                cards: myCards,
                revealedId: extra.revealedId ?? null,
                timeZone: DEFAULT_TIME_ZONE,
              })
            : null,
        nav:
          viewer.kind === "owner"
            ? await ownerTabs(env, owner.id, owner.slug, "team")
            : memberNav(
                owner.slug,
                ownerFirstName(profile.displayName),
                "team",
                await unreadFor(env.DB, owner.id, viewer),
              ),
        manage:
          viewer.kind === "owner"
            ? renderTeamSection(
                owner.slug,
                await loadMembers(env.DB, owner.id),
                noticeFor(TEAM_NOTICES, url.searchParams.get("team")),
              )
            : null,
        badges:
          viewer.kind === "owner"
            ? renderTeamBadges({
                slug: owner.slug,
                helpers: await loadBadges(env.DB, owner.id, now),
                notice: noticeFor(BADGE_NOTICES, url.searchParams.get("badge")),
              })
            : await (async () => {
                const [mine] = await loadBadges(env.DB, owner.id, now, viewer.id);
                return mine === undefined
                  ? null
                  : renderMyBadges(mine, ownerFirstName(profile.displayName));
              })(),
        sendCard:
          viewer.kind === "owner"
            ? renderSendCard({
                slug: owner.slug,
                members: await loadActiveMembers(env.DB, owner.id),
                needs: await loadCardNeeds(env.DB, owner.id),
                error: extra.cardError ?? null,
              })
            : null,
      }),
      status,
      HTML,
    );
  };

  if (request.method !== "POST") {
    const key = url.searchParams.get("done") ?? "";
    const emailed = url.searchParams.get("emailed");
    let notice = noticeFor(POST_NOTICES, key);
    if (key === "posted" && emailed !== null && /^\d{1,3}$/.test(emailed)) {
      notice = `Update posted and emailed to ${emailed} ${emailed === "1" ? "member" : "members"}.`;
    }
    const card = url.searchParams.get("card");
    return show(undefined, notice, 200, { revealedId: card });
  }

  const form = await request.formData();
  const opValue = form.get("op");
  const op = typeof opValue === "string" ? opValue : "";

  if (op === "post") {
    const result = await postMessage({
      db: env.DB,
      profile,
      viewer,
      form,
      teamUrl: `${publicUrl(url, owner.slug)}/team`,
      send: mailer(env),
      now,
    });
    if (result.kind === "draft") return show(result.draft, null, result.status);
    const wasUpdate = viewer.kind === "owner" && form.get("update") === "1";
    return redirect(
      `${teamPath}?done=posted${wasUpdate ? `&emailed=${String(result.emailed)}` : ""}`,
    );
  }
  if (viewer.kind === "owner" && op.startsWith("met:")) {
    const thanked = await markMetAndThank({
      db: env.DB,
      profileId: owner.id,
      needId: op.slice("met:".length),
      today: todayIn(DEFAULT_TIME_ZONE, new Date(now)),
      now,
      roll,
    });
    return redirect(`${teamPath}?done=${thanked.length > 0 ? "card-sent" : "gone"}#needs-h`);
  }
  if (viewer.kind === "owner" && (op.startsWith("give-badge:") || op.startsWith("take-badge:"))) {
    const done = await applyBadgeAction(env.DB, owner.id, op, form.get("badge"), now);
    return redirect(`${teamPath}?badge=${done ?? "none"}#badges`);
  }
  if (viewer.kind === "owner" && op === "send-card") {
    const result = await sendMemberCard({
      db: env.DB,
      profileId: owner.id,
      form,
      now,
      roll: roll(),
    });
    if (result.kind === "invalid") return show(undefined, null, 400, { cardError: result.message });
    return redirect(`${teamPath}?done=${result.kind === "sent" ? "card-sent" : "card-limit"}`);
  }
  if (viewer.kind === "member" && op.startsWith("open-card:")) {
    const id = op.slice("open-card:".length);
    const ok = await openCard(env.DB, owner.id, viewer.id, id, now);
    return redirect(ok ? `${teamPath}?card=${id}#gift-h` : teamPath);
  }
  if (viewer.kind === "member" && op.startsWith("claim:")) {
    const needId = op.slice("claim:".length);
    const result = await claimNeed(env.DB, owner.id, viewer.id, needId, now);
    if (result === "claimed") await alertOwnerOfClaim(env, url, owner, viewer.name, needId, now);
    return redirect(`${teamPath}?done=${result}#needs-h`);
  }
  if (op.startsWith("release:")) {
    await releaseNeed(env.DB, owner.id, viewer, op.slice("release:".length));
    return redirect(`${teamPath}?done=released#needs-h`);
  }
  if (op.startsWith("delete-post:")) {
    await deletePost(env.DB, owner.id, viewer, op);
    return redirect(`${teamPath}?done=deleted`);
  }
  if (viewer.kind === "member" && (op === "emails-on" || op === "emails-off")) {
    await setEmailUpdates(env.DB, owner.id, viewer.id, op === "emails-on");
    return redirect(`${teamPath}?done=${op}`);
  }
  if (viewer.kind === "member" && op === "leave") {
    if (form.get("sure") !== "1") return redirect(teamPath);
    await leaveTeam(env.DB, owner.id, viewer.id);
    return respond(
      page(
        "You've left the team",
        html`<h1>You've left the team</h1>
<p class="notice" role="status">Your name and email are deleted, and you're signed out. Thank you for the help you gave.</p>
<p><a href="${`/${owner.slug}`}">Back to the page</a></p>`,
      ),
      200,
      HTML,
      "no-store",
      { "Set-Cookie": clearedSessionCookie() },
    );
  }
  return redirect(teamPath);
}
