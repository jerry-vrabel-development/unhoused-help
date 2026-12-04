import { html } from "../core/html.js";
import { qrSvg } from "../core/qr.js";
import { isNeedId } from "../core/share.js";
import { renderSharePage } from "./share.js";
import { applyBadgeAction, loadBadges, renderMyBadges, renderTeamBadges } from "./badges.js";
import { validateSlug } from "../core/slug.js";
import { clearedSessionCookie, isTokenShaped } from "../core/auth.js";
import {
  type ProfileOwner,
  consumeCode,
  consumeToken,
  allow,
  clientIp,
  endSession,
  getSession,
  loadOwner,
  requestLink,
  sameOrigin,
} from "./auth.js";
import {
  DEFAULT_TIME_ZONE,
  applyMove,
  checkEditor,
  checkLinks,
  todayIn,
  warningKey,
} from "../core/editor.js";
import { renderCardSheet } from "./card.js";
import {
  applyTeamAction,
  isMemberOp,
  loadMembers,
  renderJoinPage,
  renderTeamSection,
  requestToJoin,
  sendWelcome,
} from "./team.js";
import {
  type Draft,
  type TeamProfile,
  type Viewer,
  deletePost,
  leaveTeam,
  loadMemberNames,
  loadPosts,
  loadViewer,
  postMessage,
  renderTeamPage,
  setEmailUpdates,
} from "./thread.js";
import { THREAD_LIMITS, claimAlertEmail, ownerFirstName } from "../core/thread.js";
import { loadHome, renderHome, teamWaiting } from "./home.js";
import { loadResources, renderResources } from "./resources.js";
import { loadAvatar, renderAvatarPicker, saveAvatar } from "./avatar.js";
import { faviconBytes, iconBytes, manifest } from "./install.js";
import { cleanup } from "./cleanup.js";
import {
  inviteIsValid,
  readStartForm,
  renderCreated,
  renderExpiredInvite,
  renderStartForm,
  sendFirstSignIn,
  startPage,
} from "./start.js";
import { renderPrivacyPage } from "./privacy.js";
import { DELETED_HTML, deleteProfile, exportData, renderYourData } from "./yourdata.js";
import { loadPhoto, photoNotice, renderPhotoBox, savePhoto, servePhoto } from "./photo.js";
import { loadResumeKey, renderResumeBox, resumeNotice, saveResume, serveResume } from "./resume.js";
import { PHOTO_LIMITS } from "../core/photo.js";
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
} from "./dm.js";
import { type OwnerTab, memberNav, ownerNav } from "./nav.js";
import {
  CLAIM_ALERTS_PER_DAY,
  claimNeed,
  loadActiveMembers,
  loadCardNeeds,
  loadClaimNames,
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
  thankClaimers,
} from "./claims.js";
import {
  type ThanksErrors,
  deleteThanks,
  loadCard,
  loadSentCards,
  renderCardPage,
  renderThanksSection,
  sendThanks,
} from "./thanks.js";
import {
  inputsFromStored,
  linkInputsFromStored,
  loadEditor,
  parseEditorForm,
  type EditorSection,
  issueSection,
  renderEditor,
  saveEditor,
} from "./editor.js";
import { page } from "./layout.js";
import { renderProfilePage } from "./render.js";
import { loadProfile } from "./store.js";
import { isLocalHost, publicOrigin, publicUrl } from "./urls.js";

export { publicUrl } from "./urls.js";

export interface Env {
  DB: D1Database;
  /** Cloudflare Email Service. Absent in local dev, where the link is shown on the page instead. */
  EMAIL?: SendEmail;
  /** R2 bucket for profile photos. Absent means photo upload is turned off. */
  PHOTOS?: R2Bucket;
}

/** The address sign-in emails come from (must match allowed_sender_addresses in wrangler.jsonc). */
export const MAIL_FROM = { email: "no-reply@unhoused-help.app", name: "unhoused-help.app" };

/** Headers every response carries. No scripts are served, so the CSP is strict. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self'; manifest-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
};

/**
 * A notice picked by a name from the address (?done=saved). Only the table's own keys
 * count, so names like "constructor" can't reach built-in object properties.
 */
function noticeFor(table: Readonly<Record<string, string>>, key: string | null): string | null {
  return key !== null && Object.hasOwn(table, key) ? (table[key] ?? null) : null;
}

/** Public pages may be cached briefly, so edits show within about a minute. */
const PUBLIC_CACHE = "public, max-age=60";

function respond(
  body: string,
  status: number,
  contentType: string,
  cache = "no-store",
  extra: Record<string, string> = {},
): Response {
  return new Response(body, {
    status,
    headers: { ...SECURITY_HEADERS, "Content-Type": contentType, "Cache-Control": cache, ...extra },
  });
}

const HTML = "text/html; charset=utf-8";

function redirect(location: string, status = 303, extra: Record<string, string> = {}): Response {
  return new Response(null, {
    status,
    headers: { ...SECURITY_HEADERS, Location: location, "Cache-Control": "no-store", ...extra },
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

type Page =
  | "profile"
  | "card"
  | "qr.svg"
  | "signin"
  | "signout"
  | "home"
  | "edit"
  | "about"
  | "join"
  | "team"
  | "thanks"
  | "resources"
  | "messages"
  | "unsubscribe"
  | "photo"
  | "data"
  | "share"
  | "resume.pdf"
  | "manifest.webmanifest"
  | "icon-180.png"
  | "icon-192.png"
  | "icon-512.png";
type ProfileRoute = { slug: string; page: Page };

const SUBPAGES: ReadonlySet<string> = new Set([
  "card",
  "qr.svg",
  "signin",
  "signout",
  "home",
  "edit",
  "about",
  "join",
  "team",
  "thanks",
  "resources",
  "messages",
  "unsubscribe",
  "photo",
  "data",
  "share",
  "resume.pdf",
  "manifest.webmanifest",
  "icon-180.png",
  "icon-192.png",
  "icon-512.png",
]);
const POST_PAGES: ReadonlySet<Page> = new Set([
  "data",
  "messages",
  "unsubscribe",
  "signin",
  "signout",
  "edit",
  "about",
  "join",
  "team",
  "thanks",
]);

/** '/jerry', '/jerry/', '/jerry/card', … Anything else isn't a profile route. */
function profileRoute(pathname: string): ProfileRoute | null {
  const m = /^\/([^/]+)(?:\/([^/]*))?$/.exec(pathname);
  if (!m?.[1]) return null;
  const sub = (m[2] ?? "").toLowerCase();
  if (sub !== "" && !SUBPAGES.has(sub)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  const result = validateSlug(decoded);
  if (!result.ok) return null;
  return { slug: result.slug, page: sub === "" ? "profile" : (sub as Page) };
}

function canonicalPath(route: ProfileRoute): string {
  return route.page === "profile" ? `/${route.slug}` : `/${route.slug}/${route.page}`;
}

/** Sends through Cloudflare Email Service, or null where there's no binding. */
function mailer(env: Env) {
  const binding = env.EMAIL;
  if (binding === undefined) return null;
  return async (email: { to: string; subject: string; text: string }) => {
    await binding.send({ from: MAIL_FROM, to: email.to, subject: email.subject, text: email.text });
  };
}

function signInForm(
  slug: string,
  message: string | null,
  status = 200,
  opts: { email?: string; codeFirst?: boolean } = {},
): Response {
  const codeForm = html`<section aria-labelledby="code-h" class="box">
<h2 id="code-h">Have a code from the email?</h2>
<p class="meta" id="code-hint">Type it with the same email. Handy in the installed app on an iPhone, where links open in Safari.</p>
<form method="post" action="${`/${slug}/signin`}">
<label for="code-email">Your email</label>
<input id="code-email" name="email" type="email" autocomplete="email" value="${opts.email ?? ""}" required>
<label for="code">6-digit code</label>
<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required aria-describedby="code-hint">
<button type="submit">Sign in with the code</button>
</form>
</section>`;
  const linkForm = html`<form method="post" action="${`/${slug}/signin`}">
<label for="email">Your email</label>
<input id="email" name="email" type="email" autocomplete="email" value="${opts.email ?? ""}" required>
<button type="submit">Email me a sign-in link</button>
</form>
<p class="meta">For the owner of this page and approved support team members. You'll get a link and a code that work once and expire in 15 minutes. <a href="/privacy">Privacy</a>.</p>`;
  return respond(
    page(
      "Sign in",
      html`<h1>Sign in to /${slug}</h1>
${message === null ? null : html`<p class="notice" role="status">${message}</p>`}
${opts.codeFirst === true ? html`${codeForm}${linkForm}` : html`${linkForm}${codeForm}`}
<p><a href="${`/${slug}`}">Back to the page</a></p>`,
    ),
    status,
    HTML,
  );
}

const LINK_SENT =
  "If that email belongs to this page, a sign-in link and code are on their way. Check your inbox (and spam) in a minute. Open the link, or type the code below.";
const TOO_MANY = "Too many tries for now. Please wait a while and try again.";

async function handleSignIn(
  request: Request,
  env: Env,
  url: URL,
  owner: ProfileOwner,
  now: number,
) {
  const slug = owner.slug;
  if (request.method === "GET") {
    const token = url.searchParams.get("token");
    if (token === null) return signInForm(slug, null);
    // A confirm button, not an automatic sign-in: email scanners open links, and must not spend them.
    return respond(
      page(
        "Sign in",
        html`<h1>Sign in to /${slug}</h1>
<form method="post" action="${`/${slug}/signin`}">
<input type="hidden" name="token" value="${token}">
<button type="submit">Sign in</button>
</form>`,
      ),
      200,
      HTML,
      "no-store",
      { "Referrer-Policy": "no-referrer" },
    );
  }

  if (!sameOrigin(request)) return respond("Forbidden", 403, "text/plain; charset=utf-8");
  const form = await request.formData();
  const ip = clientIp(request);

  if (form.has("code")) {
    const result = await consumeCode({
      db: env.DB,
      owner,
      rawEmail: form.get("email"),
      rawCode: form.get("code"),
      ip,
      now,
    });
    if (result.kind === "ok") {
      const to = result.memberId === null ? "home" : "team";
      return redirect(`/${slug}/${to}`, 303, { "Set-Cookie": result.cookie });
    }
    const typed = form.get("email");
    const email = typeof typed === "string" ? typed : "";
    if (result.kind === "limited")
      return signInForm(slug, TOO_MANY, 429, { email, codeFirst: true });
    return signInForm(
      slug,
      "That code didn't work. Check the newest email, or ask for a new one.",
      400,
      { email, codeFirst: true },
    );
  }

  if (form.has("token")) {
    const result = await consumeToken({ db: env.DB, owner, rawToken: form.get("token"), ip, now });
    if (result.kind === "ok") {
      // The owner edits the page; members go to the team page.
      const to = result.memberId === null ? "home" : "team";
      return redirect(`/${slug}/${to}`, 303, { "Set-Cookie": result.cookie });
    }
    if (result.kind === "limited") return signInForm(slug, TOO_MANY, 429);
    return signInForm(
      slug,
      "That link has expired or was already used. Ask for a new one below.",
      400,
    );
  }

  const send = mailer(env);
  if (send === null && !isLocalHost(url)) {
    return signInForm(slug, "Sign-in email isn't set up yet. Please try again later.", 503);
  }
  const pageUrl = publicUrl(url, slug);
  const result = await requestLink({
    db: env.DB,
    owner,
    rawEmail: form.get("email"),
    ip,
    pageAddress: pageUrl.replace(/^https?:\/\//, ""),
    signInUrl: `${pageUrl}/signin`,
    send,
    now,
  });
  switch (result.kind) {
    case "invalid":
      return signInForm(slug, "That doesn't look like an email address.", 400);
    case "limited":
      return signInForm(slug, TOO_MANY, 429);
    case "dev-link":
      return respond(
        page(
          "Sign in",
          html`<h1>Local development</h1><p>Email isn't configured here, so here's the link:</p><p><a href="${result.link}">Sign in</a></p><p>Or the code: ${result.code}</p>`,
        ),
        200,
        HTML,
      );
    default: {
      const typed = form.get("email");
      return signInForm(slug, LINK_SENT, 200, {
        email: typeof typed === "string" ? typed.trim() : "",
        codeFirst: true,
      });
    }
  }
}

/** The boxes above the editor form: support team, then "Say thank you". */
async function ownerBoxes(
  env: Env,
  data: { profileId: string; slug: string; stored: readonly { id: string; label: string }[] },
  thanks: {
    justSent?: boolean;
    values?: { name: string; email: string; needId: string; note: string; markDone: boolean };
    errors?: ThanksErrors;
  },
) {
  return renderThanksSection({
    slug: data.slug,
    needs: data.stored.map((n) => ({ id: n.id, label: n.label })),
    sent: await loadSentCards(env.DB, data.profileId),
    ...thanks,
  });
}

async function handleThanks(
  request: Request,
  env: Env,
  url: URL,
  slug: string,
  now: number,
): Promise<Response> {
  const data = await loadEditor(env.DB, slug);
  if (data === null) return notFound();
  const form = await request.formData();
  const op = form.get("op");
  if (typeof op === "string" && op.startsWith("delete:")) {
    await deleteThanks(env.DB, data.profileId, op);
    return redirect(`/${data.slug}/edit#thanks`);
  }
  const roll = (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32;
  const result = await sendThanks({
    db: env.DB,
    profile: { id: data.profileId, displayName: data.displayName },
    form,
    cardUrlBase: publicOrigin(url),
    send: mailer(env),
    today: todayIn(DEFAULT_TIME_ZONE, new Date(now)),
    now,
    roll,
  });
  if (result.kind === "sent") return redirect(`/${data.slug}/edit?thanked=1#thanks`);
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const errors: ThanksErrors =
    result.kind === "limited"
      ? [{ field: "name", message: "That's a lot of cards today. Please try again tomorrow." }]
      : result.errors;
  return respond(
    renderEditor({
      slug: data.slug,
      displayName: data.displayName,
      profile: data.profile,
      needs: inputsFromStored(data.stored),
      links: linkInputsFromStored(data.storedLinks),
      claims: await loadClaimNames(env.DB, data.profileId),
      team: await ownerBoxes(env, data, {
        values: {
          name: str("name"),
          email: str("email"),
          needId: str("need"),
          note: str("note"),
          markDone: form.get("done") === "1",
        },
        errors,
      }),
      issues: [],
      saved: false,
    }),
    result.kind === "limited" ? 429 : 400,
    HTML,
  );
}

const AVATAR_NOTICES: Readonly<Record<string, string>> = {
  saved: "Avatar saved. It's on your page now.",
  removed: "Avatar removed from your page.",
  invalid: "That didn't save. Please pick a symbol, a color and a shape.",
};

/** The owner's tabs, with the count of things waiting on the Team tab. */
async function ownerTabs(env: Env, profileId: string, slug: string, current: OwnerTab) {
  const data = await loadHome(env.DB, profileId);
  return ownerNav(
    slug,
    current,
    data === null ? 0 : teamWaiting(data),
    data === null ? 0 : data.unread,
  );
}

/**
 * The shared directory, reached from any profile. Signed in, it shows that
 * person's tabs and isn't cached; signed out, it's a public page.
 */
async function handleResources(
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

const DM_NOTICES: Readonly<Record<string, string>> = {
  sent: "Sent.",
  deleted: "Deleted.",
};

/**
 * Private messages. The owner gets an inbox and one conversation per member
 * (?with=<member id>); a member gets their one conversation with the owner.
 */
async function handleMessages(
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

/**
 * The "stop these emails" link in update emails. GET only shows a button: email
 * scanners open links, and that must never unsubscribe anyone. POST turns off
 * update emails for the member whose token it is, and nothing else.
 */
async function handleUnsubscribe(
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

async function handleHome(env: Env, url: URL, owner: ProfileOwner): Promise<Response> {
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

/** Setting up a new page from a one-time invite (/start?invite=…). */
async function handleStart(request: Request, env: Env, url: URL, now: number): Promise<Response> {
  if (request.method === "GET" || request.method === "HEAD") {
    const token = url.searchParams.get("invite");
    if (!(await inviteIsValid(env.DB, token, now)) || token === null) {
      return respond(renderExpiredInvite(), 404, HTML);
    }
    return respond(renderStartForm({ token }), 200, HTML);
  }
  if (request.method !== "POST")
    return respond("Method not allowed", 405, "text/plain; charset=utf-8");
  if (!sameOrigin(request)) return respond("Forbidden", 403, "text/plain; charset=utf-8");
  const form = await request.formData();
  const token = form.get("invite");
  const input = readStartForm(form);
  const result = await startPage({ db: env.DB, token, input, ip: clientIp(request), now });
  switch (result.kind) {
    case "expired":
      return respond(renderExpiredInvite(), 404, HTML);
    case "limited":
      return respond(
        renderStartForm({
          token: typeof token === "string" ? token : "",
          values: input,
          notice: "Too many tries from this connection. Please wait an hour and try again.",
        }),
        429,
        HTML,
      );
    case "invalid":
      return respond(
        renderStartForm({
          token: typeof token === "string" ? token : "",
          values: result.values,
          errors: result.errors,
        }),
        400,
        HTML,
      );
    case "created": {
      const devLink = await sendFirstSignIn({
        db: env.DB,
        profileId: result.profileId,
        slug: result.slug,
        ownerEmail: input.ownerEmail,
        ip: clientIp(request),
        pageAddress: publicUrl(url, result.slug).replace(/^https?:\/\//, ""),
        signInUrl: `${publicUrl(url, result.slug)}/signin`,
        send: mailer(env),
        now,
      });
      return respond(
        renderCreated({ pageAddress: publicUrl(url, result.slug), slug: result.slug, devLink }),
        201,
        HTML,
      );
    }
  }
}

/** Your data (/data): download everything, or delete the page. Owner only. */
async function handleYourData(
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

/** The Needs tab (/edit) and the Profile tab (/about): one handler, each page with its own fields. */
async function handleEdit(
  request: Request,
  env: Env,
  url: URL,
  slug: string,
  now: number,
  section: EditorSection,
): Promise<Response> {
  const data = await loadEditor(env.DB, slug);
  if (data === null) return notFound();
  const path = section === "needs" ? "edit" : "about";
  const nav = await ownerTabs(env, data.profileId, data.slug, section);
  const avatarBox = async (notice: string | null, photoNotice: string | null = null) => {
    if (section !== "about") return {};
    const photo = await loadPhoto(env.DB, data.profileId);
    return {
      top: html`${renderAvatarPicker({
        slug: data.slug,
        displayName: data.displayName,
        current: await loadAvatar(env.DB, data.profileId),
        notice,
        photoShown: photo !== null,
      })}${renderPhotoBox({
        slug: data.slug,
        current: photo,
        enabled: env.PHOTOS !== undefined,
        notice: photoNotice,
      })}${renderResumeBox({
        slug: data.slug,
        hasResume: (await loadResumeKey(env.DB, data.profileId)) !== null,
        enabled: env.PHOTOS !== undefined,
        notice: resumeNotice(url.searchParams.get("resume")),
      })}`,
    };
  };

  if (request.method !== "POST") {
    return respond(
      renderEditor({
        slug: data.slug,
        displayName: data.displayName,
        section,
        profile: data.profile,
        needs: inputsFromStored(data.stored),
        links: linkInputsFromStored(data.storedLinks),
        claims: await loadClaimNames(env.DB, data.profileId),
        ...(section === "needs"
          ? {
              team: await ownerBoxes(env, data, {
                justSent: url.searchParams.get("thanked") === "1",
              }),
            }
          : {}),
        ...(await avatarBox(
          noticeFor(AVATAR_NOTICES, url.searchParams.get("avatar")),
          photoNotice(url.searchParams.get("photo")),
        )),
        issues: [],
        saved: url.searchParams.get("saved") === "1",
        notice:
          url.searchParams.get("carded") === "1"
            ? "A thank-you card is waiting, sealed, on the team page for whoever had that need."
            : null,
        nav,
      }),
      200,
      HTML,
    );
  }

  // Refuse an oversized upload before reading it (5 MB photo plus room for the other fields).
  if (
    section === "about" &&
    Number(request.headers.get("Content-Length") ?? "0") > PHOTO_LIMITS.bytes + 64 * 1024
  ) {
    return redirect(`/${data.slug}/about?photo=too-big#photo-h`);
  }
  const form = await request.formData();
  const op = form.get("op");
  if (section === "about" && (op === "photo" || op === "photo-off")) {
    const result = await savePhoto({
      db: env.DB,
      photos: env.PHOTOS,
      profileId: data.profileId,
      form,
      now,
    });
    return redirect(`/${data.slug}/about?photo=${result}#photo-h`);
  }
  if (section === "about" && (op === "resume" || op === "resume-off")) {
    const result = await saveResume({
      db: env.DB,
      files: env.PHOTOS,
      profileId: data.profileId,
      form,
      now,
    });
    return redirect(`/${data.slug}/about?resume=${result}#resume-h`);
  }
  if (section === "about" && (op === "avatar" || op === "avatar-off")) {
    const result = await saveAvatar(env.DB, data.profileId, form);
    return redirect(`/${data.slug}/about?avatar=${result}#avatar-h`);
  }
  const parsed = parseEditorForm(form, data.stored, data.storedLinks);
  // Each page changes only its own section. Anything else in the form is ignored and the
  // stored values are kept, so nothing skips the checks for the page it belongs to.
  const profile = section === "needs" ? data.profile : parsed.profile;
  const needs =
    section === "needs" ? applyMove(parsed.needs, parsed.op) : inputsFromStored(data.stored);
  const links =
    section === "about"
      ? applyMove(parsed.links, parsed.op, "link-")
      : linkInputsFromStored(data.storedLinks);
  // Only this page's fields are checked: the rest was already saved (and confirmed) as it is.
  const issues = [...checkEditor(profile, needs), ...checkLinks(links)].filter(
    (i) => issueSection(i.field) === section,
  );
  const hasErrors = issues.some((i) => i.level === "error");
  const warningsOk = warningKey(issues) === "" || warningKey(issues) === parsed.confirmKey;
  if (hasErrors || !warningsOk) {
    return respond(
      renderEditor({
        slug: data.slug,
        displayName: data.displayName,
        section,
        profile,
        needs,
        links,
        claims: await loadClaimNames(env.DB, data.profileId),
        ...(section === "needs" ? { team: await ownerBoxes(env, data, {}) } : {}),
        ...(await avatarBox(null)),
        issues,
        saved: false,
        nav,
      }),
      400,
      HTML,
    );
  }
  await saveEditor(env.DB, data, profile, needs, todayIn(DEFAULT_TIME_ZONE, new Date(now)), links);
  // A claimed need that is now met earns its claimer a thank-you card, waiting in the app.
  const thanked = await thankClaimers({ db: env.DB, profileId: data.profileId, now, roll });
  // Moves keep you near what you were doing; a save shows the confirmation at the top.
  const isMove = /^(link-)?(up|down):/.test(parsed.op);
  if (thanked.length > 0) return redirect(`/${data.slug}/${path}?saved=1&carded=1`);
  return redirect(`/${data.slug}/${path}${isMove ? "" : "?saved=1"}`);
}

/** A random number in [0, 1) for drawing cards. */
const roll = (): number => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32;

const TEAM_NOTICES: Readonly<Record<string, string>> = {
  welcomed: "Welcome email sent.",
  carded: "Thank-you card made. It's waiting for them, sealed, on the team page.",
  "not-sent":
    "The welcome email couldn't be sent (or was sent 3 times today). They can still sign in on the team page with their email.",
};

/** Owner-only: approve, decline, remove, and (re)send welcome emails. Then back to the editor. */
async function handleMemberOp(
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

const POST_NOTICES: Readonly<Record<string, string>> = {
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

const BADGE_NOTICES: Readonly<Record<string, string>> = {
  given: "Badge given. They'll see it on their team page.",
  taken: "Badge taken back.",
  none: "Nothing changed.",
};

/** Emails the owner's help address that someone has a need. Never throws; logs nothing personal. */
async function alertOwnerOfClaim(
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
async function handleTeam(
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

async function handleJoin(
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

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const now = Date.now();
  const isRead = request.method === "GET" || request.method === "HEAD";

  if (url.pathname === "/start") return handleStart(request, env, url, now);

  if (url.pathname === "/privacy") {
    if (!isRead) return respond("Method not allowed", 405, "text/plain; charset=utf-8");
    return respond(renderPrivacyPage(), 200, HTML, PUBLIC_CACHE);
  }

  if (url.pathname === "/favicon.ico") {
    if (!isRead) return respond("Method not allowed", 405, "text/plain; charset=utf-8");
    return new Response(faviconBytes(), {
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }

  if (url.pathname === "/" || url.pathname === "/health") {
    if (!isRead) return respond("Method not allowed", 405, "text/plain; charset=utf-8");
    return url.pathname === "/"
      ? respond(HOME_HTML, 200, HTML, PUBLIC_CACHE)
      : respond("ok", 200, "text/plain; charset=utf-8");
  }

  const cardMatch = /^\/t\/([A-Za-z0-9_-]{43})$/.exec(url.pathname);
  if (cardMatch?.[1]) {
    if (!isRead) return respond("Method not allowed", 405, "text/plain; charset=utf-8");
    const card = await loadCard(env.DB, cardMatch[1]);
    if (card === null) return notFound();
    return respond(
      renderCardPage(card, `${publicOrigin(url)}/t/${card.id}`, publicUrl(url, card.profile.slug)),
      200,
      HTML,
      // A private link that may carry a personal note: never kept in a shared cache.
      "private, no-store",
    );
  }

  const route = profileRoute(url.pathname);
  if (route === null) {
    // A link copied out of a message often drags the sentence's punctuation along:
    // "/jerry/signin." or "/jerry)". Send those to the real page instead of a 404.
    const trimmed = url.pathname.replace(/(?:[.,;:!?)\]'"*]|%20|%22|%27|%29|%5D)+$/i, "");
    if (isRead && trimmed !== url.pathname) {
      const fixed = trimmed === "/privacy" ? trimmed : profileRoute(trimmed);
      if (fixed !== null) {
        const to = typeof fixed === "string" ? fixed : canonicalPath(fixed);
        return new Response(null, {
          status: 301,
          headers: { ...SECURITY_HEADERS, Location: `${to}${url.search}` },
        });
      }
    }
    return isRead ? notFound() : respond("Method not allowed", 405, "text/plain; charset=utf-8");
  }
  if (!isRead && !(request.method === "POST" && POST_PAGES.has(route.page))) {
    return respond("Method not allowed", 405, "text/plain; charset=utf-8");
  }

  // Phones often capitalize a typed URL. '/Jerry' and '/jerry/' redirect to the one real address.
  const canonical = canonicalPath(route);
  if (url.pathname !== canonical) {
    if (!isRead) return notFound();
    return new Response(null, {
      status: 301,
      headers: {
        ...SECURITY_HEADERS,
        Location: `${canonical}${url.search}`,
        "Cache-Control": PUBLIC_CACHE,
      },
    });
  }

  if (route.page === "join") return handleJoin(request, env, url, route.slug, now);
  if (route.page === "resources") return handleResources(request, env, route.slug, now);
  if (route.page === "unsubscribe") return handleUnsubscribe(request, env, url, route.slug);

  if (
    route.page === "signin" ||
    route.page === "signout" ||
    route.page === "home" ||
    route.page === "edit" ||
    route.page === "about" ||
    route.page === "team" ||
    route.page === "messages" ||
    route.page === "thanks" ||
    route.page === "data"
  ) {
    const owner = await loadOwner(env.DB, route.slug);
    if (owner === null) return notFound();
    if (route.page === "signin") return handleSignIn(request, env, url, owner, now);
    if (route.page === "signout") {
      if (isRead) return respond("Method not allowed", 405, "text/plain; charset=utf-8");
      if (!sameOrigin(request)) return respond("Forbidden", 403, "text/plain; charset=utf-8");
      const all = (await request.formData()).get("all") === "1";
      return redirect(`/${owner.slug}`, 303, {
        "Set-Cookie": await endSession(env.DB, request, all),
      });
    }
    if (route.page === "thanks" && isRead) {
      return respond("Method not allowed", 405, "text/plain; charset=utf-8");
    }
    if (request.method === "POST" && !sameOrigin(request)) {
      return respond("Forbidden", 403, "text/plain; charset=utf-8");
    }
    const session = await getSession(env.DB, request, owner.id, now);
    if (session === null) return redirect(`/${owner.slug}/signin`);
    if (route.page === "messages") {
      const viewer = await loadViewer(env.DB, owner.id, session.memberId);
      if (viewer === null) return redirect(`/${owner.slug}/signin`);
      return handleMessages(request, env, url, owner, viewer, now);
    }
    if (route.page === "team") {
      const viewer = await loadViewer(env.DB, owner.id, session.memberId);
      if (viewer === null) return redirect(`/${owner.slug}/signin`);
      if (request.method === "POST" && viewer.kind === "owner") {
        // Peek at the op without consuming the body for the thread handler.
        const op = (await request.clone().formData()).get("op");
        if (typeof op === "string" && isMemberOp(op)) {
          return handleMemberOp(env, url, owner, op, now);
        }
      }
      return handleTeam(request, env, url, owner, viewer, now);
    }
    // Only the owner edits the page. Members go to the team page.
    if (session.memberId !== null) return redirect(`/${owner.slug}/team`);
    if (route.page === "thanks") return handleThanks(request, env, url, owner.slug, now);
    if (route.page === "home") return handleHome(env, url, owner);
    if (route.page === "data") return handleYourData(request, env, owner, now);
    return handleEdit(
      request,
      env,
      url,
      owner.slug,
      now,
      route.page === "about" ? "about" : "needs",
    );
  }

  if (route.page === "resume.pdf") {
    return (await serveResume(env.DB, env.PHOTOS, route.slug)) ?? notFound();
  }
  if (route.page === "photo") {
    return (await servePhoto(env.DB, env.PHOTOS, route.slug, SECURITY_HEADERS)) ?? notFound();
  }
  const view = await loadProfile(env.DB, route.slug);
  if (view === null) return notFound();
  const pageUrl = publicUrl(url, route.slug);
  switch (route.page) {
    case "card":
      return respond(renderCardSheet(view, pageUrl), 200, HTML, PUBLIC_CACHE);
    case "share": {
      const id = url.searchParams.get("need");
      const need = isNeedId(id) ? view.needs.find((n) => n.id === id) : undefined;
      if (need === undefined) return notFound();
      return respond(
        renderSharePage(view, need, `${pageUrl}/share?need=${id ?? ""}`, pageUrl),
        200,
        HTML,
        PUBLIC_CACHE,
      );
    }
    case "manifest.webmanifest":
      return respond(
        manifest(view.profile.slug, view.profile.displayName),
        200,
        "application/manifest+json; charset=utf-8",
        PUBLIC_CACHE,
      );
    case "icon-180.png":
    case "icon-192.png":
    case "icon-512.png":
      return new Response(iconBytes(route.page), {
        headers: {
          ...SECURITY_HEADERS,
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=86400",
        },
      });
    case "qr.svg":
      return respond(
        qrSvg(pageUrl, `QR code for ${pageUrl.replace(/^https?:\/\//, "")}`),
        200,
        "image/svg+xml; charset=utf-8",
        PUBLIC_CACHE,
      );
    default:
      return respond(renderProfilePage(view, pageUrl), 200, HTML, PUBLIC_CACHE);
  }
}

export default {
  fetch: handle,
  /** Daily cleanup of expired and no-longer-needed personal data (see cleanup.ts). */
  async scheduled(_controller, env) {
    await cleanup(env.DB, Date.now());
  },
} satisfies ExportedHandler<Env>;
