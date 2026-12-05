/** Setting up a new page from an invite. */

import { clientIp, sameOrigin } from "../auth.js";
import {
  inviteIsValid,
  readStartForm,
  renderCreated,
  renderExpiredInvite,
  renderStartForm,
  sendFirstSignIn,
  startPage,
} from "../start.js";
import { publicUrl } from "../urls.js";
import { type Env, respond, HTML, mailer } from "../http.js";

/** Setting up a new page from a one-time invite (/start?invite=…). */
export async function handleStart(
  request: Request,
  env: Env,
  url: URL,
  now: number,
): Promise<Response> {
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
