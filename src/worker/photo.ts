import { PHOTO_LIMITS, cleanPhoto, displaySize } from "../core/photo.js";
import { type RawHtml, html } from "../core/html.js";
import { checkText } from "../core/safety.js";
import { allow } from "./auth.js";

/**
 * The optional photo on the Profile tab. The file is cleaned (location and other metadata
 * removed) before it is stored in R2, and the original bytes are never kept anywhere.
 */

export const PHOTO_UPLOADS_PER_DAY = 20;
const DAY = 24 * 60 * 60 * 1000;

export type PhotoResult =
  | "saved"
  | "removed"
  | "empty"
  | "too-big"
  | "unreadable"
  | "need-alt"
  | "alt-unsafe"
  | "busy"
  | "off";

export const PHOTO_NOTICES: Readonly<Record<PhotoResult, string>> = {
  saved: "Photo saved. It's on your page now, with location data removed.",
  removed: "Photo removed. Your avatar shows instead, if you have one.",
  empty: "Choose a photo first.",
  "too-big": "That photo is over 5 MB. Try a smaller one.",
  unreadable: "That file isn't a JPEG or PNG photo we can read. Try another.",
  "need-alt": "Write a short description of the photo, for people who can't see it.",
  "alt-unsafe":
    "The description mentions a phone number, address, time or routine. Please leave those out.",
  busy: "That's a lot of uploads today. Try again tomorrow.",
  off: "Photo uploads aren't available right now.",
};

/** The notice for a ?photo= result in the address, or null for anything else. */
export function photoNotice(param: string | null): string | null {
  return param !== null && Object.hasOwn(PHOTO_NOTICES, param)
    ? PHOTO_NOTICES[param as PhotoResult]
    : null;
}

interface StoredPhoto {
  key: string;
  type: string;
  alt: string;
  width: number;
  height: number;
}

/** The stored photo's details (no image bytes), or null if there's none. */
export async function loadPhoto(db: D1Database, profileId: string): Promise<StoredPhoto | null> {
  const row = await db
    .prepare(
      "SELECT photo_key, photo_type, photo_alt, photo_width, photo_height FROM profiles WHERE id = ?",
    )
    .bind(profileId)
    .first<{
      photo_key: string | null;
      photo_type: string | null;
      photo_alt: string | null;
      photo_width: number | null;
      photo_height: number | null;
    }>();
  if (
    row?.photo_key == null ||
    row.photo_type == null ||
    row.photo_alt == null ||
    row.photo_width == null ||
    row.photo_height == null
  ) {
    return null;
  }
  return {
    key: row.photo_key,
    type: row.photo_type,
    alt: row.photo_alt,
    width: row.photo_width,
    height: row.photo_height,
  };
}

/** Checks the description shown to screen readers. Empty, too long or unsafe text is refused. */
export function checkAlt(
  raw: string,
): { ok: true; alt: string } | { ok: false; result: PhotoResult } {
  const alt = raw.replace(/\s+/g, " ").trim();
  if (alt === "") return { ok: false, result: "need-alt" };
  if (alt.length > PHOTO_LIMITS.alt) return { ok: false, result: "need-alt" };
  if (checkText(alt).issues.length > 0) return { ok: false, result: "alt-unsafe" };
  return { ok: true, alt };
}

/**
 * Adds, replaces or removes the owner's photo. The upload is re-encoded by cleanPhoto
 * (core/photo.ts), which strips location and camera data; only the cleaned copy is stored, under a
 * random key, and the old file is deleted. The description is checked like any other page text.
 */
export async function savePhoto(opts: {
  db: D1Database;
  photos: R2Bucket | undefined;
  profileId: string;
  form: FormData;
  now: number;
}): Promise<PhotoResult> {
  const { db, photos, profileId, form } = opts;
  if (photos === undefined) return "off";
  const old = await loadPhoto(db, profileId);

  if (form.get("op") === "photo-off") {
    await db
      .prepare(
        "UPDATE profiles SET photo_key = NULL, photo_type = NULL, photo_alt = NULL, photo_width = NULL, photo_height = NULL WHERE id = ?",
      )
      .bind(profileId)
      .run();
    if (old !== null) await photos.delete(old.key);
    return "removed";
  }

  const altRaw = form.get("alt");
  const alt = checkAlt(typeof altRaw === "string" ? altRaw : "");
  if (!alt.ok) return alt.result;
  const file = form.get("photo");
  if (file === null || typeof file === "string" || file.size === 0) return "empty";
  if (file.size > PHOTO_LIMITS.bytes) return "too-big";
  const cleaned = cleanPhoto(new Uint8Array(await file.arrayBuffer()));
  if (!cleaned.ok) return "unreadable";
  if (!(await allow(db, `photo:${profileId}`, PHOTO_UPLOADS_PER_DAY, DAY, opts.now))) return "busy";

  const { photo } = cleaned;
  const size = displaySize(photo);
  const key = `photos/${profileId}/${crypto.randomUUID()}`;
  await photos.put(key, photo.bytes, { httpMetadata: { contentType: photo.type } });
  await db
    .prepare(
      "UPDATE profiles SET photo_key = ?, photo_type = ?, photo_alt = ?, photo_width = ?, photo_height = ? WHERE id = ?",
    )
    .bind(key, photo.type, alt.alt, size.width, size.height, profileId)
    .run();
  if (old !== null) await photos.delete(old.key);
  return "saved";
}

/** The photo itself, for the public page. Only types we wrote are served. */
export async function servePhoto(
  db: D1Database,
  photos: R2Bucket | undefined,
  slug: string,
  headers: Readonly<Record<string, string>>,
): Promise<Response | null> {
  if (photos === undefined) return null;
  const row = await db
    .prepare("SELECT photo_key, photo_type FROM profiles WHERE slug = ? AND status = 'active'")
    .bind(slug)
    .first<{ photo_key: string | null; photo_type: string | null }>();
  if (row?.photo_key == null) return null;
  if (row.photo_type !== "image/jpeg" && row.photo_type !== "image/png") return null;
  const object = await photos.get(row.photo_key);
  if (object === null) return null;
  return new Response(object.body, {
    headers: {
      ...headers,
      "Content-Type": row.photo_type,
      "Content-Disposition": "inline",
      "Cache-Control": "public, max-age=300",
    },
  });
}

export function photoImg(opts: {
  slug: string;
  version: string;
  alt: string;
  width: number;
  height: number;
}): RawHtml {
  return html`<img class="photo" src="${`/${opts.slug}/photo?v=${opts.version}`}" alt="${opts.alt}" width="${String(opts.width)}" height="${String(opts.height)}">`;
}

export function renderPhotoBox(opts: {
  slug: string;
  current: StoredPhoto | null;
  enabled: boolean;
  notice: string | null;
}): RawHtml {
  const { current } = opts;
  return html`<section aria-labelledby="photo-h" class="box" id="photo">
<h2 id="photo-h">Your photo (optional)</h2>
${opts.notice === null ? null : html`<p class="notice" role="status">${opts.notice}</p>`}
${
  current === null
    ? html`<p>No photo on your page. If you add one, it shows instead of your avatar.</p>`
    : html`<div class="avatar-now">${photoImg({ slug: opts.slug, version: current.key.slice(-8), alt: `Your photo: ${current.alt}`, width: current.width, height: current.height })}
<p>On your page now, instead of your avatar. Description: ${current.alt}</p></div>`
}
<p class="warn" id="photo-warn"><strong>Think first:</strong> a photo lets people recognize you in person. An avatar doesn't.</p>
<p class="meta">We remove location and camera data from the file before saving it. Still, check the background doesn't show where you stay.</p>
${
  opts.enabled
    ? html`<form method="post" action="${`/${opts.slug}/about`}" enctype="multipart/form-data">
<label for="photo-file">Photo (JPEG or PNG, up to 5 MB)</label>
<input type="file" id="photo-file" name="photo" accept="image/jpeg,image/png" aria-describedby="photo-warn">
<label for="photo-alt">Describe the photo for people who can't see it</label>
<input type="text" id="photo-alt" name="alt" maxlength="${String(PHOTO_LIMITS.alt)}" aria-describedby="photo-alt-hint">
<p class="meta" id="photo-alt-hint">For example: "Me smiling, with my dog." Don't say where it was taken.</p>
<button type="submit" name="op" value="photo" class="primary">${current === null ? "Add photo" : "Replace photo"}</button>
${current === null ? null : html`<button type="submit" name="op" value="photo-off">Remove photo from my page</button>`}
</form>`
    : html`<p class="meta">Photo uploads aren't available right now.</p>`
}
</section>`;
}
