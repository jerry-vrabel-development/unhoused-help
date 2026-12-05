/**
 * The Worker's entry: the router and the default export, nothing else. The runtime reads every
 * export of this file as a possible handler, so constants and handlers live in their own modules
 * (handlers/, http.ts, routes.ts). test/entry.test.ts checks this.
 */
import { qrSvg } from "../core/qr.js";
import { isNeedId } from "../core/share.js";
import { renderSharePage } from "./share.js";
import { endSession, getSession, loadOwner, sameOrigin } from "./auth.js";
import { renderCardSheet } from "./card.js";
import { isMemberOp } from "./team.js";
import { loadViewer } from "./thread.js";
import { faviconBytes, iconBytes, manifest } from "./install.js";
import { cleanup } from "./cleanup.js";
import { renderPrivacyPage } from "./privacy.js";
import { servePhoto } from "./photo.js";
import { serveResume } from "./resume.js";
import { loadCard, renderCardPage } from "./thanks.js";
import { findPage, renderFront } from "./front.js";
import { renderProfilePage } from "./render.js";
import { loadProfile } from "./store.js";
import { publicOrigin, publicUrl } from "./urls.js";
import {
  type Env,
  SECURITY_HEADERS,
  PUBLIC_CACHE,
  respond,
  HTML,
  redirect,
  notFound,
} from "./http.js";
import { POST_PAGES, profileRoute, canonicalPath } from "./routes.js";
import { handleSignIn } from "./handlers/signin.js";
import { handleThanks } from "./handlers/thanks.js";
import { handleResources } from "./handlers/resources.js";
import { handleMessages } from "./handlers/messages.js";
import { handleUnsubscribe } from "./handlers/unsubscribe.js";
import { handleHome } from "./handlers/home.js";
import { handleStart } from "./handlers/start.js";
import { handleYourData } from "./handlers/yourdata.js";
import { handleEdit } from "./handlers/edit.js";
import { handleMemberOp, handleTeam } from "./handlers/team.js";
import { handleJoin } from "./handlers/join.js";

export { publicUrl } from "./urls.js";
// Tests and scripts import these from here, as they did before the split.
export { type Env, MAIL_FROM, SECURITY_HEADERS } from "./http.js";

/**
 * Every request comes through here. Pages outside a profile first (/start, /privacy, /favicon.ico,
 * /, /t/<card>), then /<slug>/<page>: fix the address's spelling with a redirect, check the method,
 * then send signed-in pages through the session check and the rest to the public pages.
 */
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
    if (url.pathname === "/health") return respond("ok", 200, "text/plain; charset=utf-8");
    const typed = url.searchParams.get("name");
    if (typed === null || typed.trim() === "")
      return respond(renderFront(), 200, HTML, PUBLIC_CACHE);
    const found = findPage(typed.slice(0, 200));
    return found.kind === "go"
      ? redirect(`/${found.slug}`)
      : respond(renderFront(found.typed), 400, HTML);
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
