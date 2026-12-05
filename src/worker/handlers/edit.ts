/** The Needs and Profile tabs, and everything posted to them. */

import { html } from "../../core/html.js";
import {
  DEFAULT_TIME_ZONE,
  applyMove,
  checkEditor,
  checkLinks,
  todayIn,
  warningKey,
} from "../../core/editor.js";
import { loadAvatar, renderAvatarPicker, saveAvatar } from "../avatar.js";
import { loadPhoto, photoNotice, renderPhotoBox, savePhoto } from "../photo.js";
import { loadResumeKey, renderResumeBox, resumeNotice, saveResume } from "../resume.js";
import { PHOTO_LIMITS } from "../../core/photo.js";
import { loadClaimNames, thankClaimers } from "../claims.js";
import {
  inputsFromStored,
  linkInputsFromStored,
  loadEditor,
  parseEditorForm,
  type EditorSection,
  issueSection,
  renderEditor,
  saveEditor,
} from "../editor.js";
import { type Env, noticeFor, respond, HTML, redirect, notFound } from "../http.js";
import { ownerBoxes, ownerTabs, roll } from "../handlers/shared.js";

export const AVATAR_NOTICES: Readonly<Record<string, string>> = {
  saved: "Avatar saved. It's on your page now.",
  removed: "Avatar removed from your page.",
  invalid: "That didn't save. Please pick a symbol, a color and a shape.",
};

/** The Needs tab (/edit) and the Profile tab (/about): one handler, each page with its own fields. */
export async function handleEdit(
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
