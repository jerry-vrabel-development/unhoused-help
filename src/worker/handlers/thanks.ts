/** Sending a thank-you card from the Needs tab. */

import { DEFAULT_TIME_ZONE, todayIn } from "../../core/editor.js";
import { loadClaimNames } from "../claims.js";
import { type ThanksErrors, deleteThanks, sendThanks } from "../thanks.js";
import { inputsFromStored, linkInputsFromStored, loadEditor, renderEditor } from "../editor.js";
import { publicOrigin } from "../urls.js";
import { type Env, respond, HTML, redirect, notFound, mailer } from "../http.js";
import { ownerBoxes } from "../handlers/shared.js";

/**
 * "Say thank you" on the Needs tab (POST only): send a card by email, or delete a sent one. A form
 * with mistakes comes back as the Needs tab, with what was typed kept.
 */
export async function handleThanks(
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
      hasError: true,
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
