/** Signing in: the form, email links and 6-digit codes. */

import { html } from "../../core/html.js";
import {
  type ProfileOwner,
  consumeCode,
  consumeToken,
  clientIp,
  requestLink,
  sameOrigin,
} from "../auth.js";
import { page, titled } from "../layout.js";
import { isLocalHost, publicUrl } from "../urls.js";
import { type Env, respond, HTML, redirect, mailer } from "../http.js";

/**
 * The sign-in page. After a link is sent, the code box comes first: in the installed app on an
 * iPhone, links open in Safari instead, so typing the code is how to sign in there.
 */
export function signInForm(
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
      titled("Sign in", status >= 400),
      html`<h1>Sign in to /${slug}</h1>
${message === null ? null : html`<p class="notice" role="status">${message}</p>`}
${opts.codeFirst === true ? html`${codeForm}${linkForm}` : html`${linkForm}${codeForm}`}
<p><a href="${`/${slug}`}">Back to the page</a></p>`,
    ),
    status,
    HTML,
  );
}

/**
 * Shown whether or not the email belongs to the page, so the form can't be used to find out who
 * owns a page or who's on its team.
 */
export const LINK_SENT =
  "If that email belongs to this page, a sign-in link and code are on their way. Check your inbox (and spam) in a minute. Open the link, or type the code below.";
/** Shown when a sign-in rate limit is hit. */
export const TOO_MANY = "Too many tries for now. Please wait a while and try again.";

/**
 * /signin. GET shows the form, or a confirm button for a link (see below). POST takes one of three
 * things: a code, a link's token, or an email to send a new link and code to.
 */
export async function handleSignIn(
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
